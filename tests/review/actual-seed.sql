-- New private review cluster only; order snapshots deliberately differ from current catalogue prices.
BEGIN;
DO $guard$ BEGIN
  IF current_setting('pondfish.fixture',true) IS DISTINCT FROM 'local-review'
    OR inet_server_addr() IS NULL OR NOT (inet_server_addr() <<= inet '127.0.0.0/8' OR inet_server_addr() = inet '::1') THEN
    RAISE EXCEPTION 'Requires a disposable, explicitly marked loopback review cluster';
  END IF;
END $guard$;
DO $check$ BEGIN
 IF to_regclass('public.sales_controls') IS NULL OR EXISTS(SELECT FROM fish) OR EXISTS(SELECT FROM customers) OR EXISTS(SELECT FROM admins)
   OR EXISTS(SELECT FROM bookings) OR EXISTS(SELECT FROM sales_controls) THEN
   RAISE EXCEPTION 'Seed requires an empty, migrated sales-review fixture';
 END IF;
END $check$;
INSERT INTO admins(id,name,email,password_hash,is_super_admin) VALUES
 ('40000000-0000-4000-8000-000000000001','Review store admin','review@pondfish.invalid','$2b$10$RdKd1WkpA9.dxQ5K.2a5fOSDe/4ezw6TBPmV/26OCvHax7ypJUzmK',true);
INSERT INTO workers(id,name,mobile_number,password_hash,store_id) VALUES
 ('40000000-0000-4000-8000-000000000002','Review counter staff','9000000003','local-review-2026-fixture:6c3042ff608a481c3ea42a8806b6b07b909cd340cd1a8f6f5c8bbe4991d2c54b27f09409aa3a922be25922c84991253cf4a9494a996c7b6f63d2f6774de609bd','pond');
INSERT INTO customers(id,name,mobile_number,is_demo,area,age) VALUES
 ('20000000-0000-4000-8000-000000000001','Review demo customer','9000000001',true,'Review pickup counter',25),
 ('20000000-0000-4000-8000-000000000002','Review checkout customer','9000000002',false,'Review pickup counter',25);
INSERT INTO categories(id,name,slug,display_order) VALUES('50000000-0000-4000-8000-000000000001','Freshwater fish','freshwater',1);
INSERT INTO fish(id,category_id,name,description,unit_price,physical_available,online_bookable) VALUES
 ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','Review Rohu','Synthetic catalogue item. ₹240 per kilogram.',240,true,true),
 ('10000000-0000-4000-8000-000000000002','50000000-0000-4000-8000-000000000001','Review Catla','Synthetic optional checkout add-on.',150,true,true),
 ('10000000-0000-4000-8000-000000000003','50000000-0000-4000-8000-000000000001','Review Tilapia','Synthetic unavailable line for the reorder review.',180,false,false);
-- Explicit synthetic store settings: no default/business-hour assumptions.
INSERT INTO settings(key,value) VALUES ('store_info','{"storeId":"pond","name":"Review store","openingTime":"08:30 AM","closingTime":"06:00 PM"}');
UPDATE fish SET image_url='/logo.png' WHERE online_bookable;
INSERT INTO inventory(fish_id,physical_quantity,reserved_quantity,available_quantity,updated_at)
 SELECT id,CASE WHEN online_bookable THEN 80 ELSE 0 END,0,CASE WHEN online_bookable THEN 80 ELSE 0 END,now() FROM fish;
INSERT INTO bookings(id,customer_id,booking_code,qr_code_data,total_amount,sub_credit_used,razorpay_paid,status,is_demo,store_id,created_at,updated_at,expires_at)
 VALUES('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','PF-REVIEW-DEMO','fixture-only',350,0,0,'COMPLETED',true,'pond',now()-interval '3 days',now()-interval '3 days',now()-interval '1 day'),
 ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','PF-REVIEW-PAST','fixture-only',350,0,0,'COMPLETED',false,'pond',now()-interval '3 days',now()-interval '3 days',now()-interval '1 day');
INSERT INTO booking_items(booking_id,fish_id,quantity_kg,unit_price,subtotal)
 SELECT b.id,line.id,1,line.price,line.price FROM bookings b CROSS JOIN (VALUES
 ('10000000-0000-4000-8000-000000000001'::uuid,200),('10000000-0000-4000-8000-000000000003'::uuid,150)) line(id,price);
INSERT INTO sales_controls(store_id,version,controls)
SELECT 'pond',1,jsonb_build_object('recommendationPct',10,'eligibleFishIds',jsonb_build_array('10000000-0000-4000-8000-000000000002'::text),
 'cutting','{"enabled":false,"amount":0}'::jsonb,'labour','{"enabled":false,"amount":0}'::jsonb,
 'threshold','{"enabled":true,"minimum":500,"discountPct":100,"freeCutting":true,"freeLabour":true}'::jsonb,
 'slots',(SELECT jsonb_agg(jsonb_build_object('day',to_char((now() AT TIME ZONE 'Asia/Kolkata')::date + d,'YYYY-MM-DD'),
    'time',tm,'capacity',cap,'fishKg','{"10000000-0000-4000-8000-000000000001":30,"10000000-0000-4000-8000-000000000002":12}'::jsonb)
    ORDER BY d,tm) FROM (VALUES(1,'09:30',3),(1,'15:00',1),(7,'10:00',2)) s(d,tm,cap)));
-- Retain the previous sample legacy windows for upgrade/receipt regression,
-- but make the revised configuration authoritative for new synthetic orders.
UPDATE sales_controls SET scheduling='{"enabled":true,"eligibleFishIds":["10000000-0000-4000-8000-000000000001","10000000-0000-4000-8000-000000000002"]}'::jsonb
 WHERE store_id='pond';
COMMIT;
