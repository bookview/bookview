// BookView Stage 2 — web app configuration.
//
// SUPABASE_ANON_KEY is the project's *anon public* key (Supabase
// dashboard -> Settings -> API). It is safe to ship in the page: Row
// Level Security does the real guarding. It is filled in below with
// the live project's anon public key — that is intentional and safe
// to ship. (If it were ever emptied, the app would fall back to
// local demo mode, data in the browser only.)
window.BOOKVIEW_CONFIG = {
  SUPABASE_URL: "https://fdpjttnpgeikvmewkkne.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZkcGp0dG5wZ2Vpa3ZtZXdra25lIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg2NjcxOTUsImV4cCI6MjExNDI0MzE5NX0.J1nl6fs3ia4XsAvigKJb-RXIBx-NC_97UGPUIWiXszY",
  VA_FUNCTION: "va",
  // ACCESS POLICY — invite-only. The database is the real gate: the
  // handle_new_user trigger creates a profile (and therefore a board)
  // only for emails on invite_allowlist. This flag is the client half
  // of that policy: while true, an account with no profile gets the
  // invite-only screen. To open sign-up later: set this to false AND
  // ship the migration that lets the trigger create profiles for any
  // email — flipping this flag alone changes nothing in the database.
  INVITE_ONLY: true,
  // Stripe: TEST mode only, and switched OFF for Phase 1. No checkout
  // is reachable while this is false, and the billing Edge Function
  // independently refuses every request until its own flag is set.
  STRIPE_ENABLED: false,
  STRIPE_PUBLISHABLE_KEY_TEST: ""
};
