// GET /api/config → the public Supabase settings the browser needs.
// The anon key is public by design; every table is protected by row-level security (supabase/schema.sql).
module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const url = process.env.SUPABASE_URL, anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return res.status(500).json({ error: 'Set SUPABASE_URL and SUPABASE_ANON_KEY in the Vercel project settings.' });
  res.status(200).json({ url, anonKey });
};
