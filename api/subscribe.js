// Função que recebe o e-mail do site e cadastra na Brevo.
// A chave da API fica só aqui, no servidor, nunca no HTML.
//
// Variáveis de ambiente (configure no painel da hospedagem):
//   BREVO_API_KEY          chave da API da Brevo (obrigatória)
//   BREVO_LIST_ID          número da lista onde os assinantes entram (obrigatória)
//   BREVO_DOI_TEMPLATE_ID  número do modelo de confirmação (double opt-in). Opcional:
//                          se vazio, o contato entra direto na lista, sem confirmação.
//   SITE_URL               endereço do site, ex.: https://thecompass.com.br
//                          (para onde a pessoa vai depois de confirmar)

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  // Tolera espaços, aspas e "#" colados junto com os valores.
  const clean = (v) => String(v || '').trim().replace(/^["']|["']$/g, '').trim();
  const toId = (v) => Number(clean(v).replace(/[^\d]/g, ''));

  const apiKey = clean(process.env.BREVO_API_KEY);
  const listId = toId(process.env.BREVO_LIST_ID);
  const doiTemplate = toId(process.env.BREVO_DOI_TEMPLATE_ID) || null;
  const siteUrl = clean(process.env.SITE_URL).replace(/\/+$/, '');

  if (!apiKey || !listId) {
    // Diz só o NOME da variável que falhou, nunca o valor.
    const missing = [];
    if (!apiKey) missing.push('BREVO_API_KEY');
    if (!listId) missing.push('BREVO_LIST_ID');
    console.error('not_configured', missing.join(','));
    return res.status(500).json({ error: 'not_configured', missing });
  }

  const body = typeof req.body === 'string' ? safeParse(req.body) : req.body || {};
  const email = String(body.email || '').trim().toLowerCase();

  // Campo escondido: robôs costumam preenchê-lo. Finge sucesso e não faz nada.
  if (body.website) return res.status(200).json({ ok: true });

  if (!EMAIL_RE.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'invalid_email' });
  }

  const headers = {
    'api-key': apiKey,
    'content-type': 'application/json',
    accept: 'application/json',
  };

  try {
    let r;
    if (doiTemplate) {
      // Double opt-in: a Brevo manda um e-mail de confirmação.
      r = await fetch('https://api.brevo.com/v3/contacts/doubleOptinConfirmation', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email,
          includeListIds: [listId],
          templateId: doiTemplate,
          redirectionUrl: siteUrl ? siteUrl + '/?confirmado=1' : 'https://example.com',
        }),
      });
    } else {
      // Cadastro direto na lista.
      r = await fetch('https://api.brevo.com/v3/contacts', {
        method: 'POST',
        headers,
        body: JSON.stringify({ email, listIds: [listId], updateEnabled: true }),
      });
    }

    // 2xx = criado. 400 com "duplicate" = já cadastrado, tratamos como sucesso
    // para não revelar quem já assina.
    if (r.ok) return res.status(200).json({ ok: true });

    const detail = await r.json().catch(() => ({}));
    if (r.status === 400 && /duplicate|already/i.test(JSON.stringify(detail))) {
      return res.status(200).json({ ok: true });
    }

    console.error('brevo_error', r.status, detail);
    return res.status(502).json({
      error: 'upstream',
      brevo_status: r.status,
      brevo_code: detail.code || null,
      brevo_message: detail.message || null,
    });
  } catch (err) {
    console.error('brevo_fetch_failed', err);
    return res.status(502).json({ error: 'upstream' });
  }
};

function safeParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
