require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const https = require('https');
const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');

const app = express();
const PORT = process.env.PORT || 3001;

// Configuración de AWS SES
const sesClient = new SESClient({
  region: process.env.AWS_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

const verifyRecaptchaToken = (token) => {
  const secret = process.env.RECAPTCHA_SECRET_KEY;
  if (!secret) {
    throw new Error('RECAPTCHA_SECRET_KEY no configurada');
  }

  const postData = new URLSearchParams({
    secret,
    response: token,
  }).toString();

  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        hostname: 'www.google.com',
        path: '/recaptcha/api/siteverify',
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(postData),
        },
      },
      (res) => {
        let body = '';

        res.on('data', (chunk) => {
          body += chunk;
        });

        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (error) {
            reject(error);
          }
        });
      }
    );

    request.on('error', reject);
    request.write(postData);
    request.end();
  });
};

// reCAPTCHA v3 da a cada envío un puntaje de 0 (bot) a 1 (persona). El umbral es
// bajo a propósito: perder a un cliente real cuesta más que dejar pasar un bot, y la
// trampa `website` ya atrapa la mayoría de ellos.
const RECAPTCHA_MIN_SCORE = Number(process.env.RECAPTCHA_MIN_SCORE) || 0.3;
const RECAPTCHA_ACTION = 'contacto';

// Lo que escribe el visitante va dentro del HTML del correo: hay que escaparlo para
// que no pueda meter enlaces o formato que parezcan nuestros.
const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Largo máximo de cada campo. El formulario no los acerca; solo frenan abusos.
const MAX_LARGO = { nombre: 100, email: 254, telefono: 30, interes: 60, mensaje: 5000 };

// nginx es el único proxy delante del backend. Sin esto, Express ve todas las
// visitas como 127.0.0.1 y el límite de envíos se vuelve uno solo para todo el sitio.
app.set('trust proxy', 1);

// Middlewares de seguridad
app.use(helmet());
app.use(cors({
  origin: process.env.CORS_ORIGIN || 'https://geodesik.cl',
  methods: ['POST'],
}));
app.use(express.json({ limit: '20kb' }));

// Rate limiting - máximo 5 solicitudes por 15 minutos por IP
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Demasiadas solicitudes desde esta IP, por favor intenta más tarde.',
});

app.use('/api/contact', limiter);

// Endpoint de salud
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'Geodesik Contact API' });
});

// Endpoint de contacto
app.post('/api/contact', async (req, res) => {
  const { nombre, email, telefono, interes, mensaje, website, formCreatedAt, captchaToken } = req.body;

  if (website) {
    return res.status(400).json({
      success: false,
      message: 'Envío inválido detectado.',
    });
  }

  if (!captchaToken) {
    return res.status(400).json({
      success: false,
      message: 'Captcha inválido o no enviado.',
    });
  }

  try {
    const verification = await verifyRecaptchaToken(String(captchaToken));
    const scoreOk = typeof verification.score === 'number' && verification.score >= RECAPTCHA_MIN_SCORE;
    if (!verification.success || verification.action !== RECAPTCHA_ACTION || !scoreOk) {
      if (verification.success) {
        console.warn(`reCAPTCHA rechazado: score=${verification.score} action=${verification.action}`);
      }
      return res.status(400).json({
        success: false,
        message: 'Captcha inválido. Por favor intenta nuevamente.',
      });
    }
  } catch (error) {
    console.error('Error verificando reCAPTCHA:', error);
    return res.status(500).json({
      success: false,
      message: 'Error de validación de captcha. Por favor inténtalo más tarde.',
    });
  }

  const timeSinceCreated = Date.now() - (formCreatedAt || 0);
  if (timeSinceCreated < 3000) {
    return res.status(400).json({
      success: false,
      message: 'Por favor completa el formulario antes de enviar.',
    });
  }

  // Validaciones básicas
  if (!nombre || !email || !mensaje || !interes) {
    return res.status(400).json({
      success: false,
      message: 'Por favor completa todos los campos requeridos.',
    });
  }

  const campos = { nombre, email, telefono: telefono || '', interes, mensaje };
  const invalido = Object.entries(campos).some(
    ([campo, valor]) => typeof valor !== 'string' || valor.length > MAX_LARGO[campo]
  );
  if (invalido) {
    return res.status(400).json({
      success: false,
      message: 'Algún campo del formulario no es válido o es demasiado largo.',
    });
  }

  // Validar formato de email
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return res.status(400).json({
      success: false,
      message: 'Por favor ingresa un email válido.',
    });
  }

  // Versiones escapadas para el HTML; el asunto va en una sola línea.
  const h = Object.fromEntries(Object.entries(campos).map(([k, v]) => [k, escapeHtml(v)]));
  const interesAsunto = interes.replace(/[\r\n]+/g, ' ');

  try {
    // Preparar el contenido del email
    const emailParams = {
      Source: process.env.SES_FROM_EMAIL || 'ventas@geodesik.cl',
      Destination: {
        ToAddresses: [process.env.SES_TO_EMAIL || 'ventas@geodesik.cl'],
      },
      ReplyToAddresses: [email], // Permite responder directamente al cliente
      Message: {
        Subject: {
          Data: `Nuevo contacto desde geodesik.cl - ${interesAsunto}`,
          Charset: 'UTF-8',
        },
        Body: {
          Html: {
            Data: `
              <!DOCTYPE html>
              <html>
                <head>
                  <style>
                    body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
                    .container { max-width: 600px; margin: 0 auto; padding: 20px; }
                    .header { background: linear-gradient(135deg, #B8860B, #8B6914); color: white; padding: 20px; border-radius: 8px 8px 0 0; }
                    .content { background: #f9f9f9; padding: 20px; border: 1px solid #ddd; border-top: none; border-radius: 0 0 8px 8px; }
                    .field { margin-bottom: 15px; }
                    .label { font-weight: bold; color: #B8860B; }
                    .value { margin-top: 5px; padding: 10px; background: white; border-left: 3px solid #B8860B; }
                  </style>
                </head>
                <body>
                  <div class="container">
                    <div class="header">
                      <h2 style="margin:0;">📧 Nuevo mensaje de contacto</h2>
                    </div>
                    <div class="content">
                      <div class="field">
                        <div class="label">👤 Nombre:</div>
                        <div class="value">${h.nombre}</div>
                      </div>
                      <div class="field">
                        <div class="label">📧 Email:</div>
                        <div class="value"><a href="mailto:${h.email}">${h.email}</a></div>
                      </div>
                      ${telefono ? `
                      <div class="field">
                        <div class="label">📱 Teléfono:</div>
                        <div class="value">${h.telefono}</div>
                      </div>
                      ` : ''}
                      <div class="field">
                        <div class="label">🎯 Producto de interés:</div>
                        <div class="value">${h.interes}</div>
                      </div>
                      <div class="field">
                        <div class="label">💬 Mensaje:</div>
                        <div class="value">${h.mensaje}</div>
                      </div>
                      <hr style="margin: 20px 0; border: none; border-top: 1px solid #ddd;">
                      <p style="color: #666; font-size: 12px; margin: 0;">
                        Este mensaje fue enviado desde el formulario de contacto de geodesik.cl
                      </p>
                    </div>
                  </div>
                </body>
              </html>
            `,
            Charset: 'UTF-8',
          },
          Text: {
            Data: `
Nuevo mensaje de contacto - Geodesik

Nombre: ${nombre}
Email: ${email}
${telefono ? `Teléfono: ${telefono}` : ''}
Producto de interés: ${interes}

Mensaje:
${mensaje}

---
Este mensaje fue enviado desde el formulario de contacto de geodesik.cl
            `,
            Charset: 'UTF-8',
          },
        },
      },
    };

    // Enviar email usando AWS SES
    const command = new SendEmailCommand(emailParams);
    await sesClient.send(command);

    res.json({
      success: true,
      message: '¡Gracias por tu mensaje! Nos pondremos en contacto contigo pronto.',
    });

  } catch (error) {
    console.error('Error al enviar email:', error);
    res.status(500).json({
      success: false,
      message: 'Hubo un error al enviar tu mensaje. Por favor intenta nuevamente.',
    });
  }
});

// Manejo de rutas no encontradas
app.use((req, res) => {
  res.status(404).json({ success: false, message: 'Endpoint no encontrado' });
});

// Solo local: el público entra por nginx, nunca directo al puerto.
app.listen(PORT, '127.0.0.1', () => {
  console.log(`🚀 Servidor backend corriendo en puerto ${PORT}`);
});
