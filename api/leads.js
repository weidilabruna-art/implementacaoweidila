import { put, list, del } from '@vercel/blob';

const SENHA = process.env.PAINEL_SENHA || 'weidila2026';

function autenticado(req) {
  return (req.headers['x-senha'] || '') === SENHA;
}

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return req.body;
}

async function notificarPorEmail(lead) {
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.NOTIFY_EMAIL;
  if (!apiKey || !to) return;

  const from = process.env.NOTIFY_FROM || 'Implementação Audax (Perfil Weidila) <onboarding@resend.dev>';
  const html = `
    <h2>Nova aplicação recebida!</h2>
    <p><b>Nome:</b> ${lead.nome}</p>
    <p><b>WhatsApp:</b> ${lead.whatsapp}</p>
    <p><b>E-mail:</b> ${lead.email}</p>
    <p><b>Nicho / Profissão:</b> ${lead.nicho || '—'}</p>
    <p><b>Instagram:</b> ${lead.instagram || '—'}</p>
    <p><b>Faturamento médio:</b> ${lead.faturamento || '—'}</p>
    <hr>
    <p><a href="https://www.weidilabruna.store/painel/">Abrir Painel de Aplicações</a></p>
  `;

  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: to.split(',').map((s) => s.trim()).filter(Boolean),
        subject: `Nova aplicação: ${lead.nome}`,
        html,
      }),
    });
  } catch {
    // Não bloqueia o cadastro do lead caso o e-mail falhe
  }
}

function getToken() {
  if (process.env.BLOB_READ_WRITE_TOKEN) return process.env.BLOB_READ_WRITE_TOKEN;
  const entry = Object.entries(process.env).find(([k, v]) => k.endsWith('_READ_WRITE_TOKEN') && v);
  return entry ? entry[1] : '';
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  const token = getToken();
  if (!token) {
    return res.status(500).json({
      erro: 'BLOB_READ_WRITE_TOKEN não configurado. Conecte um Vercel Blob Store no painel da Vercel e faça um Redeploy.'
    });
  }

  try {
    if (req.method === 'POST') {
      const b = parseBody(req);
      const nome = String(b.nome || '').trim();
      const email = String(b.email || '').trim();
      const whatsapp = String(b.whatsapp || '').trim();

      if (!nome || !email || !whatsapp) {
        return res.status(400).json({ erro: 'Nome, e-mail e telemóvel são obrigatórios.' });
      }

      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const pathname = `leads/${id}.json`;

      const lead = {
        id,
        criadoEm: new Date().toISOString(),
        status: 'novo',
        nota: '',
        nome,
        email,
        whatsapp,
        nicho: String(b.nicho || '').trim(),
        instagram: String(b.instagram || '').trim(),
        faturamento: String(b.faturamento || '').trim(),
        utm_source: String(b.utm_source || '').trim(),
        utm_campaign: String(b.utm_campaign || '').trim(),
        utm_content: String(b.utm_content || '').trim(),
        utm_medium: String(b.utm_medium || '').trim(),
      };

      const blob = await put(pathname, JSON.stringify(lead), {
        access: 'private',
        addRandomSuffix: false,
        contentType: 'application/json',
        token,
      });

      await notificarPorEmail(lead);

      return res.status(201).json({ ok: true, id: lead.id, _arq: blob.pathname });
    }

    if (!autenticado(req)) {
      return res.status(401).json({ erro: 'Não autorizado' });
    }

    if (req.method === 'GET') {
      const { blobs } = await list({ prefix: 'leads/', limit: 1000, token });
      const leads = await Promise.all(
        blobs.map(async (b) => {
          try {
            const r = await fetch(b.url, {
              cache: 'no-store',
              headers: { Authorization: `Bearer ${token}` }
            });
            if (!r.ok) return null;
            const data = await r.json();
            return { ...data, _arq: b.pathname, _url: b.url };
          } catch {
            return null;
          }
        })
      );

      const validos = leads
        .filter(Boolean)
        .sort((a, b) => new Date(b.criadoEm || 0) - new Date(a.criadoEm || 0));

      return res.status(200).json(validos);
    }

    if (req.method === 'PATCH') {
      const b = parseBody(req);
      const pathname = String(b._arq || '');
      if (!pathname.startsWith('leads/') || !pathname.endsWith('.json')) {
        return res.status(400).json({ erro: 'Referência inválida.' });
      }

      const { blobs } = await list({ prefix: pathname, limit: 1, token });
      const alvo = blobs.find((item) => item.pathname === pathname);
      if (!alvo) {
        return res.status(404).json({ erro: 'Aplicação não encontrada.' });
      }

      const r = await fetch(alvo.url, {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` }
      });
      const atual = await r.json();

      const atualizado = {
        ...atual,
        ...(b.status !== undefined ? { status: String(b.status) } : {}),
        ...(b.nota !== undefined ? { nota: String(b.nota) } : {}),
        atualizadoEm: new Date().toISOString(),
      };

      await put(pathname, JSON.stringify(atualizado), {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: 'application/json',
        token,
      });

      return res.status(200).json({ ...atualizado, _arq: pathname });
    }

    if (req.method === 'DELETE') {
      const b = parseBody(req);
      const urlOrPath = String(b._url || b._arq || '');
      if (!urlOrPath) {
        return res.status(400).json({ erro: 'Referência inválida.' });
      }
      await del(urlOrPath, { token });
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ erro: 'Método não permitido' });
  } catch (err) {
    return res.status(500).json({ erro: err?.message || 'Erro interno' });
  }
}
