import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

export interface IamStackProps extends cdk.StackProps {
  readonly projectName: string;
  readonly fromEmail: string;
}

export class IamStack extends cdk.Stack {
  public readonly sesUser: iam.User;

  constructor(scope: Construct, id: string, props: IamStackProps) {
    super(scope, id, props);

    // Crear usuario IAM específico para SES
    this.sesUser = new iam.User(this, 'SesUser', {
      userName: `${props.projectName}-ses-user`,
    });

    // Política restrictiva solo para SES con el email específico
    const sesPolicy = new iam.Policy(this, 'SesPolicy', {
      policyName: `${props.projectName}-ses-policy`,
      statements: [
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          actions: [
            'ses:SendEmail',
            'ses:SendRawEmail',
          ],
          resources: ['*'], // SES requiere * para estas acciones
          conditions: {
            StringEquals: {
              'ses:FromAddress': props.fromEmail,
            },
          },
        }),
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          actions: [
            'ses:GetSendQuota',
            'ses:GetSendStatistics',
          ],
          resources: ['*'],
        }),
      ],
    });

    sesPolicy.attachToUser(this.sesUser);

    // La access key NO se crea aquí. Si se crea en el stack, CloudFormation deja la
    // llave secreta como output legible para cualquiera con acceso de lectura a la
    // cuenta. Se crea a mano con `aws iam create-access-key` y va directo a GitHub
    // Secrets (ver cdk/README.md).

    new cdk.CfnOutput(this, 'UserArn', {
      value: this.sesUser.userArn,
      description: 'ARN of the IAM user',
      exportName: 'GeodesikSesUserArn',
    });

    new cdk.CfnOutput(this, 'FromEmail', {
      value: props.fromEmail,
      description: 'SES_FROM_EMAIL - Add this to GitHub Secrets',
    });

    new cdk.CfnOutput(this, 'ToEmail', {
      value: props.fromEmail,
      description: 'SES_TO_EMAIL - Add this to GitHub Secrets',
    });
  }
}
