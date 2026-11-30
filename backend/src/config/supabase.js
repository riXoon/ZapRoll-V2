const { createClient } = require('@supabase/supabase-js');
require('./env');

const supabaseUrl = process.env.SUPABASE_URL?.trim() || process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

const missing = [];
if (!supabaseUrl) missing.push('SUPABASE_URL (or EXPO_PUBLIC_SUPABASE_URL)');
if (!supabaseServiceKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');

if (missing.length) {
  throw new Error(`Missing Supabase configuration. Set ${missing.join(' and ')} in backend/.env or the process environment.`);
}

const supabase = createClient(supabaseUrl, supabaseServiceKey);

module.exports = supabase;
