// Envio de SMS. NÃO há simulação: se o provedor não estiver configurado,
// smsHabilitado() é falso, as rotas de SMS respondem "sms_indisponivel" e a
// interface orienta o colaborador a procurar o RH.
//
// Provedor implementado: Twilio (API REST Messages). Variáveis:
//   SMS_PROVIDER=twilio, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
import { env } from "./env.ts";

export function smsHabilitado(): boolean {
  return Deno.env.get("SMS_PROVIDER") === "twilio" &&
    !!Deno.env.get("TWILIO_ACCOUNT_SID") && !!Deno.env.get("TWILIO_AUTH_TOKEN") && !!Deno.env.get("TWILIO_FROM");
}

export async function enviarSms(para: string, mensagem: string): Promise<void> {
  if (!smsHabilitado()) throw new Error("SMS não configurado");
  const sid = env("TWILIO_ACCOUNT_SID");
  const corpo = new URLSearchParams({ To: para, From: env("TWILIO_FROM"), Body: mensagem });
  const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(`${sid}:${env("TWILIO_AUTH_TOKEN")}`),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: corpo,
  });
  if (!resp.ok) {
    // Não registrar o número nem a mensagem.
    throw new Error(`Falha no provedor de SMS (HTTP ${resp.status})`);
  }
}
