-- Smart Dustbin Monitoring, Sensor Readings & Automatic Alert Management
-- Ready for ESP32 + Ultrasonic Sensor (HC-SR04) integration via Supabase REST/RPC

-- 1. Smart Dustbins Table
CREATE TABLE IF NOT EXISTS public.smart_dustbins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dustbin_code text UNIQUE NOT NULL,
  location_name text NOT NULL,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  waste_type text NOT NULL CHECK (waste_type IN ('Dry', 'Wet', 'E-Waste', 'Sanitary')),
  fill_percentage integer NOT NULL DEFAULT 0 CHECK (fill_percentage >= 0 AND fill_percentage <= 100),
  connection_status text NOT NULL DEFAULT 'Offline' CHECK (connection_status IN ('Online', 'Offline')),
  sensor_distance_cm double precision,
  weight_kg double precision NOT NULL DEFAULT 0,
  bin_height_cm double precision NOT NULL DEFAULT 100,
  device_id text DEFAULT '',
  last_updated timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Historical Sensor Readings Table (ESP32 Ultrasonic logs)
CREATE TABLE IF NOT EXISTS public.dustbin_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dustbin_id uuid NOT NULL REFERENCES public.smart_dustbins(id) ON DELETE CASCADE,
  fill_percentage integer NOT NULL CHECK (fill_percentage >= 0 AND fill_percentage <= 100),
  distance_cm double precision,
  weight_kg double precision DEFAULT 0,
  connection_status text NOT NULL DEFAULT 'Online' CHECK (connection_status IN ('Online', 'Offline')),
  recorded_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Automatic Alerts Table
CREATE TABLE IF NOT EXISTS public.dustbin_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dustbin_id uuid NOT NULL REFERENCES public.smart_dustbins(id) ON DELETE CASCADE,
  dustbin_code text NOT NULL,
  location_name text NOT NULL,
  fill_percentage integer NOT NULL CHECK (fill_percentage >= 0 AND fill_percentage <= 100),
  alert_type text NOT NULL CHECK (alert_type IN ('Warning', 'Critical')),
  status text NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Acknowledged', 'Resolved')),
  acknowledged_by uuid REFERENCES public.profiles(id),
  resolved_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Enable RLS (Admin-only access)
ALTER TABLE public.smart_dustbins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dustbin_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dustbin_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_manage_smart_dustbins" ON public.smart_dustbins;
CREATE POLICY "admin_manage_smart_dustbins" ON public.smart_dustbins
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

DROP POLICY IF EXISTS "admin_manage_dustbin_readings" ON public.dustbin_readings;
CREATE POLICY "admin_manage_dustbin_readings" ON public.dustbin_readings
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

DROP POLICY IF EXISTS "admin_manage_dustbin_alerts" ON public.dustbin_alerts;
CREATE POLICY "admin_manage_dustbin_alerts" ON public.dustbin_alerts
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- 4. Automatic Alert Trigger Function (Prevents Duplicate Alerts)
-- 0-69%: Normal, 70-84%: Warning, 85-100%: Critical
CREATE OR REPLACE FUNCTION public.handle_dustbin_reading_alert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_alert_type text;
  v_existing_id uuid;
BEGIN
  IF NEW.fill_percentage >= 85 THEN
    v_alert_type := 'Critical';
  ELSIF NEW.fill_percentage >= 70 THEN
    v_alert_type := 'Warning';
  ELSE
    -- Normal level (0-69%): no new alert
    RETURN NEW;
  END IF;

  -- If escalated to Critical, auto-resolve any open Warning for this dustbin
  IF v_alert_type = 'Critical' THEN
    UPDATE public.dustbin_alerts
    SET status = 'Resolved', updated_at = now()
    WHERE dustbin_id = NEW.id
      AND alert_type = 'Warning'
      AND status IN ('New', 'Acknowledged');
  END IF;

  -- Check for an existing open alert of the same type to avoid duplicates
  SELECT id INTO v_existing_id
  FROM public.dustbin_alerts
  WHERE dustbin_id = NEW.id
    AND alert_type = v_alert_type
    AND status IN ('New', 'Acknowledged')
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.dustbin_alerts
    SET fill_percentage = NEW.fill_percentage,
        location_name = NEW.location_name,
        updated_at = now()
    WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.dustbin_alerts (
      dustbin_id, dustbin_code, location_name, fill_percentage, alert_type, status
    ) VALUES (
      NEW.id, NEW.dustbin_code, NEW.location_name, NEW.fill_percentage, v_alert_type, 'New'
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_smart_dustbin_alert ON public.smart_dustbins;
CREATE TRIGGER trg_smart_dustbin_alert
  AFTER INSERT OR UPDATE OF fill_percentage ON public.smart_dustbins
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_dustbin_reading_alert();

-- 5. ESP32 + Ultrasonic + Load Cell Sensor Ingestion RPC
CREATE OR REPLACE FUNCTION public.ingest_dustbin_reading(
  p_dustbin_code text,
  p_distance_cm double precision DEFAULT NULL,
  p_fill_percentage integer DEFAULT NULL,
  p_device_id text DEFAULT NULL,
  p_weight_grams double precision DEFAULT NULL,
  p_location_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bin public.smart_dustbins%ROWTYPE;
  v_fill integer;
  v_weight_kg double precision;
BEGIN
  SELECT * INTO v_bin
  FROM public.smart_dustbins
  WHERE dustbin_code = p_dustbin_code
  LIMIT 1;

  -- Auto-register bin if ESP32 sends a new dustbin_code (e.g. WB001)
  IF NOT FOUND THEN
    INSERT INTO public.smart_dustbins (
      dustbin_code, location_name, latitude, longitude, waste_type, fill_percentage, connection_status, bin_height_cm, device_id
    ) VALUES (
      p_dustbin_code,
      COALESCE(NULLIF(p_location_name, ''), 'ESP32 Smart Bin'),
      23.2599,
      77.4126,
      'Dry',
      0,
      'Online',
      20,
      COALESCE(p_device_id, '')
    )
    RETURNING * INTO v_bin;
  END IF;

  IF p_fill_percentage IS NOT NULL THEN
    v_fill := GREATEST(0, LEAST(100, p_fill_percentage));
  ELSIF p_distance_cm IS NOT NULL AND v_bin.bin_height_cm > 0 THEN
    v_fill := GREATEST(0, LEAST(100, ROUND(((v_bin.bin_height_cm - p_distance_cm) / v_bin.bin_height_cm) * 100)::integer));
  ELSE
    RAISE EXCEPTION 'Provide either p_fill_percentage or p_distance_cm';
  END IF;

  v_weight_kg := CASE
    WHEN p_weight_grams IS NOT NULL THEN ROUND((GREATEST(0, p_weight_grams) / 1000.0)::numeric, 3)
    ELSE v_bin.weight_kg
  END;

  UPDATE public.smart_dustbins
  SET fill_percentage = v_fill,
      sensor_distance_cm = COALESCE(p_distance_cm, sensor_distance_cm),
      weight_kg = v_weight_kg,
      device_id = COALESCE(NULLIF(p_device_id, ''), device_id),
      location_name = COALESCE(NULLIF(p_location_name, ''), location_name),
      connection_status = 'Online',
      last_updated = now()
  WHERE id = v_bin.id;

  INSERT INTO public.dustbin_readings (dustbin_id, fill_percentage, distance_cm, weight_kg, connection_status)
  VALUES (v_bin.id, v_fill, p_distance_cm, v_weight_kg, 'Online');

  RETURN jsonb_build_object(
    'ok', true,
    'dustbin_code', p_dustbin_code,
    'fill_percentage', v_fill,
    'weight_kg', v_weight_kg,
    'recorded_at', now()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.ingest_dustbin_reading(text, double precision, integer, text, double precision, text) TO anon, authenticated;

-- 6. Enable Supabase Realtime
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'smart_dustbins'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.smart_dustbins;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'dustbin_alerts'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.dustbin_alerts;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'dustbin_readings'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.dustbin_readings;
  END IF;
END $$;
