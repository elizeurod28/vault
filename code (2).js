import admin from "firebase-admin";

function getDb() {
  if (!admin.apps.length) {
    const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!rawJson) {
      throw new Error("FIREBASE_SERVICE_ACCOUNT não configurada no servidor.");
    }
    const serviceAccount = JSON.parse(rawJson);
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
  }
  return admin.firestore();
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  try {
    const { paymentId, uid, plan } = req.body || {};
    if (!paymentId || !uid || !plan) {
      return res.status(400).json({ error: "Parâmetros ausentes (paymentId, uid, plan)." });
    }

    const ASAAS_KEY = process.env.ASAAS_API_KEY;
    const ASAAS_BASE = process.env.ASAAS_BASE_URL || "https://api.asaas.com/v3";

    const payRes = await fetch(`${ASAAS_BASE}/payments/${encodeURIComponent(paymentId)}`, {
      headers: { "access_token": ASAAS_KEY }
    });
    const payData = await payRes.json();

    if (!payRes.ok) {
      return res.status(400).json({ error: payData?.errors?.[0]?.description || "Cobrança não encontrada no Asaas." });
    }

    const paidStatuses = ["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"];
    const isPaid = paidStatuses.includes(payData.status);

    if (!isPaid) {
      return res.status(200).json({
        paid: false,
        status: payData.status
      });
    }

    if (payData.externalReference && !payData.externalReference.startsWith(`${uid}|`)) {
      return res.status(403).json({ error: "Cobrança não pertence a este usuário." });
    }

    const db = getDb();
    const cfgSnap = await db.doc("config/plans").get();
    const cfg = cfgSnap.exists ? cfgSnap.data() : {};
    const targetLimit =
      plan === "recurring"
        ? Number(cfg.recurring || 300)
        : Number(cfg.one_time || 70);

    await db.doc(`users/${uid}`).set(
      {
        plan,
        audioLimit: targetLimit,
        status: "active",
        lastPaymentId: paymentId,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );

    return res.status(200).json({
      paid: true,
      status: payData.status,
      plan,
      audioLimit: targetLimit
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Erro ao verificar pagamento." });
  }
}
