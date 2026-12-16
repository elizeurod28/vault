export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  try {
    const { uid, email, displayName, cpfCnpj, plan, amount } = req.body || {};
    if (!uid || !email || !plan) {
      return res.status(400).json({ error: "Dados obrigatórios ausentes (uid, email, plan)." });
    }

    const numericValue = Number(amount);
    if (!numericValue || numericValue < 0.01) {
      return res.status(400).json({ error: "Valor inválido para cobrança Pix." });
    }

    const ASAAS_KEY = process.env.ASAAS_API_KEY;
    const ASAAS_BASE = process.env.ASAAS_BASE_URL || "https://api.asaas.com/v3";

    if (!ASAAS_KEY) {
      return res.status(500).json({ error: "ASAAS_API_KEY não configurada no servidor." });
    }

    const headers = {
      "Content-Type": "application/json",
      "access_token": ASAAS_KEY
    };

    const cleanDoc = String(cpfCnpj || "").replace(/\D/g, "");
    if (cleanDoc.length !== 11 && cleanDoc.length !== 14) {
      return res.status(400).json({ error: "Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido." });
    }

    let customerId = null;
    const searchRes = await fetch(`${ASAAS_BASE}/customers?cpfCnpj=${cleanDoc}`, { headers });
    const searchData = await searchRes.json();
    if (searchData?.data?.length > 0) {
      customerId = searchData.data[0].id;
    } else {
      const custRes = await fetch(`${ASAAS_BASE}/customers`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: displayName || email.split("@")[0] || "Cliente Vault",
          email,
          cpfCnpj: cleanDoc
        })
      });
      const custData = await custRes.json();
      if (!custRes.ok || !custData.id) {
        return res.status(400).json({ error: custData?.errors?.[0]?.description || "Erro ao registrar pagador no Asaas." });
      }
      customerId = custData.id;
    }

    const dueDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const planName = plan === "recurring" ? "Plano Recorrente (300 áudios)" : "Plano Pagamento Único (70 áudios)";

    const payRes = await fetch(`${ASAAS_BASE}/payments`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        customer: customerId,
        billingType: "PIX",
        value: Number(numericValue.toFixed(2)),
        dueDate,
        description: `Beat Vault - ${planName}`,
        externalReference: `${uid}|${plan}`
      })
    });
    const payData = await payRes.json();
    if (!payRes.ok || !payData.id) {
      return res.status(400).json({ error: payData?.errors?.[0]?.description || "Erro ao criar cobrança Pix no Asaas." });
    }

    const qrRes = await fetch(`${ASAAS_BASE}/payments/${payData.id}/pixQrCode`, { headers });
    const qrData = await qrRes.json();
    if (!qrRes.ok || !qrData.payload) {
      return res.status(400).json({ error: qrData?.errors?.[0]?.description || "Erro ao obter QR Code Pix no Asaas." });
    }

    return res.status(200).json({
      paymentId: payData.id,
      status: payData.status,
      encodedImage: qrData.encodedImage,
      payload: qrData.payload
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Erro interno ao gerar Pix." });
  }
}
