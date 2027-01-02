import { redirect } from 'next/navigation'
import { createClient } from './server'
import { SAM_ALLOWED_EMAIL, SAM_LOGIN_PATH, isSupabaseConfigured } from './config'

/**
 * Server-side gate for every /sam page.
 *
 * Middleware already redirects visitors without a session, but middleware is
 * the wrong place to be the only check: it is easy to break with a matcher
 * change, and it cannot see the `admins` table. So each page calls this too.
 *
 * Three conditions, all required:
 *   1. a valid Supabase session (revalidated, not just a cookie)
 *   2. the email matches SAM_ALLOWED_EMAIL, when that is configured
 *   3. the user is in the `admins` table — enforced by RLS on every read
 */
export async function getAdminSession() {
  if (!isSupabaseConfigured) {
    return { ok: false as const, status: 401 as const, supabase: null, user: null }
  }

  const supabase = createClient()

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()

  if (error || !user) {
    return { ok: false as const, status: 401 as const, supabase, user: null }
  }

  const email = (user.email ?? '').toLowerCase()

  if (SAM_ALLOWED_EMAIL && email !== SAM_ALLOWED_EMAIL) {
    return { ok: false as const, status: 403 as const, supabase, user }
  }

  const { data: adminRow } = await supabase
    .from('admins')
    .select('user_id')
    .eq('user_id', user.id)
    .maybeSingle()

  if (!adminRow) {
    return { ok: false as const, status: 403 as const, supabase, user }
  }

  return { ok: true as const, status: 200 as const, supabase, user }
}

export async function requireAdmin() {
  const session = await getAdminSession()

  if (!session.ok || !session.user || !session.supabase) {
    if (session.status === 403 && session.user && session.supabase) {
      await session.supabase.auth.signOut()
      redirect(
        `${SAM_LOGIN_PATH}?error=${
          SAM_ALLOWED_EMAIL &&
          (session.user.email ?? '').toLowerCase() !== SAM_ALLOWED_EMAIL
            ? 'not_allowed'
            : 'not_admin'
        }`
      )
    }
    redirect(SAM_LOGIN_PATH)
  }

  return { supabase: session.supabase, user: session.user }
}
