-- Allow Admin to read user emails from auth.users for User Management & Restore list
CREATE OR REPLACE FUNCTION public.admin_get_user_emails()
RETURNS TABLE(id uuid, email text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Unauthorized: only administrators can view user emails';
  END IF;

  RETURN QUERY
  SELECT u.id, u.email::text
  FROM auth.users u;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_get_user_emails() TO authenticated;
