import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  WooCommerceInstallError,
  WooCommerceInstallService,
  type ReturnResult,
  type WooCommerceFailure,
  type WooCommerceStartFailure,
} from '@dentsupply/integrations';
import { apiError } from '../../identity/http/api-error.js';

const START_MESSAGES: Record<
  WooCommerceStartFailure,
  { status: HttpStatus; message: string }
> = {
  INVALID_STORE_URL: {
    status: HttpStatus.BAD_REQUEST,
    message:
      'La dirección de tu tienda no es válida. Ingresa la dirección https de tu sitio, sin ruta (por ejemplo, https://mitienda.cl).',
  },
  STORE_UNREACHABLE: {
    status: HttpStatus.BAD_REQUEST,
    message:
      'No pudimos conectar con tu tienda. Revisa la dirección e inténtalo de nuevo.',
  },
  STORE_REDIRECTS: {
    status: HttpStatus.BAD_REQUEST,
    message:
      'Tu tienda redirige a otra dirección. Ingresa la dirección final de tu sitio.',
  },
  STORE_ALREADY_CONNECTED: {
    status: HttpStatus.CONFLICT,
    message: 'Esa tienda ya está conectada a otro proveedor.',
  },
};

/** Spanish copy of each way a connection can end (shown by the web app). */
export const WOOCOMMERCE_FAILURE_MESSAGES: Record<WooCommerceFailure, string> =
  {
    UNKNOWN_TOKEN:
      'No encontramos esa solicitud de conexión. Inicia la conexión de nuevo desde el panel.',
    TOKEN_EXPIRED:
      'La solicitud de conexión venció (dura 15 minutos). Inicia la conexión de nuevo.',
    TOKEN_USED:
      'Esa solicitud de conexión ya se usó. Inicia la conexión de nuevo si necesitas reconectar.',
    DENIED:
      'No autorizaste el acceso en tu tienda. No se guardó ninguna clave.',
    PERMISSION_EXCESSIVE:
      'Las claves tenían permisos de escritura. Vuelve a conectar y autoriza solo lectura; no se guardó ninguna clave.',
    INVALID_KEYS:
      'Tu tienda envió claves con un formato inesperado. No se guardó nada; inténtalo de nuevo.',
    KEYS_REJECTED:
      'Tu tienda rechazó las claves al probarlas. No se guardó nada; inténtalo de nuevo.',
    STORE_URL_INVALID:
      'La dirección de tu tienda no es válida. No se guardó ninguna clave.',
    STORE_UNREACHABLE:
      'No pudimos probar las claves en tu tienda. No se guardó nada; inténtalo de nuevo en unos minutos.',
    NOT_ALLOWED:
      'Tu rol o la suscripción ya no permiten conectar integraciones. No se guardó nada.',
    STORE_ALREADY_CONNECTED: 'Esa tienda ya está conectada a otro proveedor.',
    NOT_RECEIVED:
      'Todavía no recibimos la autorización de tu tienda. Si no aparece conectada en unos segundos, inicia la conexión de nuevo.',
    INTERNAL: 'No pudimos completar la conexión. Inténtalo de nuevo.',
  };

@Injectable()
export class WooCommerceIntegrationService {
  constructor(
    @Inject(WooCommerceInstallService)
    private readonly install: WooCommerceInstallService,
  ) {}

  /** Starts the authorization flow of the caller's supplier. */
  async connect(input: {
    supplierId: string;
    userId: string;
    sessionId: string;
    storeUrl: string;
  }) {
    try {
      const started = await this.install.start(input);
      return {
        authorizationUrl: started.authorizationUrl,
        expiresAt: started.expiresAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof WooCommerceInstallError) {
        const mapped = START_MESSAGES[error.code];
        throw apiError(mapped.status, error.code, mapped.message);
      }
      throw error;
    }
  }

  /**
   * The POST WooCommerce makes to the callback. The answer never depends on
   * the outcome (the merchant's browser learns it through the return URL), so
   * a prober learns nothing about which tokens exist.
   */
  async callback(body: unknown): Promise<{ received: true }> {
    await this.install.receiveCallback(body);
    return { received: true };
  }

  /** What the returning browser sees (only the user that started the flow). */
  returned(input: {
    token: unknown;
    success: boolean;
    userId: string;
    sessionId: string;
  }): Promise<ReturnResult> {
    return this.install.outcomeForBrowser(input);
  }
}
