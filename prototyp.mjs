// Netlify-funktion: tar emot svaren från prototyp.html och låter Claude skriva texterna till utkastet.
// Kräver miljövariabeln ANTHROPIC_API_KEY i Netlify (Site configuration → Environment variables).
// Valfritt: PROTOTYP_MODEL för att byta modell.

const SYSTEM = `Du skriver texterna till ett första utkast av en svensk hemsida för ett litet företag eller en privatperson.
Skriv på enkel, naturlig svenska. Inga klyschor, inga utropstecken, inga emojis. Hitta inte på siffror, priser eller påståenden om kunder och resultat utom produktpriser när produkter efterfrågas (sätt då rimliga exempelpriser).
Svara ENDAST med giltig JSON enligt detta schema, utan text före eller efter:
{
  "headline": "max 7 ord, säger vad företaget gör eller lovar",
  "subheadline": "1–2 meningar, max 30 ord, riktad till målgruppen",
  "cta": "knapptext, 2–3 ord",
  "services": [{"title":"2–4 ord","text":"1 mening, max 18 ord"}],   // exakt 3
  "products": [{"name":"2–4 ord","price":"t.ex. 349 kr"}],          // exakt 3 om produkter säljs, annars tom lista
  "usps": ["max 6 ord"],                                            // exakt 3
  "about": "2 meningar om företaget, max 40 ord"
}`;

const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8" } });

function clean(spec) {
  const arr = (x) => (Array.isArray(x) ? x : []);
  return {
    headline: clip(spec.headline, 90),
    subheadline: clip(spec.subheadline, 260),
    cta: clip(spec.cta, 30) || "Kontakta oss",
    services: arr(spec.services).slice(0, 3).map((s) => ({ title: clip(s?.title, 50), text: clip(s?.text, 160) })),
    products: arr(spec.products).slice(0, 3).map((p) => ({ name: clip(p?.name, 50), price: clip(p?.price, 20) })),
    usps: arr(spec.usps).slice(0, 3).map((u) => clip(u, 60)),
    about: clip(spec.about, 320),
  };
}

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Endast POST" }, 405);

  let b;
  try { b = await req.json(); } catch { return json({ error: "Ogiltig förfrågan" }, 400); }
  if (b.website) return json({ error: "Ogiltig förfrågan" }, 400); // honeypot mot robotar

  const a = {
    namn: clip(b.namn, 80),
    bransch: clip(b.bransch, 300),
    kunder: clip(b.kunder, 200),
    produkter: b.produkter === true,
    vilka: clip(b.vilka, 200),
    ort: clip(b.ort, 80),
    kansla: ["stilren", "varm", "kraftfull"].includes(b.kansla) ? b.kansla : "stilren",
    epost: clip(b.epost, 120),
  };
  if (!a.namn || !a.bransch || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.epost))
    return json({ error: "Fyll i namn, verksamhet och e-post." }, 400);

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return json({ error: "API-nyckel saknas" }, 500);

  const user = `Företagets namn: ${a.namn}
Verksamhet: ${a.bransch}
Målgrupp: ${a.kunder || "ej angiven"}
Säljer produkter på sajten: ${a.produkter ? "ja – " + (a.vilka || "ej angivet vilka") : "nej"}
Ort/område: ${a.ort || "ej angivet"}
Önskad känsla: ${a.kansla}`;

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: process.env.PROTOTYP_MODEL || "claude-haiku-5-5",
        max_tokens: 900,
        system: SYSTEM,
        messages: [{ role: "user", content: user }],
      }),
    });
    if (!r.ok) return json({ error: "AI-tjänsten svarade inte" }, 502);
    const data = await r.json();
    const text = (data.content || []).map((c) => c.text || "").join("");
    const i = text.indexOf("{"), j = text.lastIndexOf("}");
    const spec = clean(JSON.parse(text.slice(i, j + 1)));
    if (!spec.headline || spec.services.length < 3) return json({ error: "Ofullständigt svar" }, 502);
    return json(spec);
  } catch {
    return json({ error: "Kunde inte skapa utkastet" }, 502);
  }
};
