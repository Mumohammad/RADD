/** Print the current TOTP code for the SAMPLE admin account. Development only. */
import { generateTotp } from '../modules/auth/crypto';

const secret = process.env.TOTP_SECRET ?? 'JBSWY3DPEHPK3PXP';
console.log(`TOTP code for the SAMPLE admin account: ${generateTotp(secret)} (valid ~30s)`);
