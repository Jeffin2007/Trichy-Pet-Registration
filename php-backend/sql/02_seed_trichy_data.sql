-- Official Tiruchirappalli City Municipal Corporation Zone (1-5), Ward (1-65) & Street Reference Data
USE tcmc_pet_registration;

INSERT IGNORE INTO zones (zone_id, zone_label) VALUES
  ('1', 'Zone 1 — Srirangam / ஸ்ரீரங்கம்'),
  ('2', 'Zone 2 — Ariyamangalam / அரியமங்கலம்'),
  ('3', 'Zone 3 — Golden Rock / பொன்மலை'),
  ('4', 'Zone 4 — K. Abishekapuram / கே. அபிஷேகபுரம்'),
  ('5', 'Zone 5 — Ponmalai & Woraiyur / உறையூர்');

-- Exact official ward-to-zone mapping (65 wards)
INSERT IGNORE INTO wards (ward_no, zone_id) VALUES
  -- Zone 1: 1 2 3 4 5 6 7 12 13 14 15 19 21
  ('1','1'),('2','1'),('3','1'),('4','1'),('5','1'),('6','1'),('7','1'),
  ('12','1'),('13','1'),('14','1'),('15','1'),('19','1'),('21','1'),
  -- Zone 2: 17 18 20 30 31 32 33 34 47 48 49 50 59
  ('17','2'),('18','2'),('20','2'),('30','2'),('31','2'),('32','2'),('33','2'),
  ('34','2'),('47','2'),('48','2'),('49','2'),('50','2'),('59','2'),
  -- Zone 3: 16 35 36 37 38 39 40 41 42 43 44 45 46
  ('16','3'),('35','3'),('36','3'),('37','3'),('38','3'),('39','3'),('40','3'),
  ('41','3'),('42','3'),('43','3'),('44','3'),('45','3'),('46','3'),
  -- Zone 4: 51 52 53 54 56 57 58 60 61 62 63 64 65
  ('51','4'),('52','4'),('53','4'),('54','4'),('56','4'),('57','4'),('58','4'),
  ('60','4'),('61','4'),('62','4'),('63','4'),('64','4'),('65','4'),
  -- Zone 5: 8 9 10 11 22 23 24 25 26 27 28 29 55
  ('8','5'),('9','5'),('10','5'),('11','5'),('22','5'),('23','5'),('24','5'),
  ('25','5'),('26','5'),('27','5'),('28','5'),('29','5'),('55','5');

-- Default Tiruchirappalli streets by zone
INSERT IGNORE INTO streets (zone_id, ward_no, street_name) VALUES
  ('1','','Ammamandapam Road (Srirangam)'),
  ('1','','South Chitra Street (Srirangam)'),
  ('1','','North Uthara Street (Srirangam)'),
  ('1','','Thiruvanaikoil Trunk Road'),
  ('1','','Kollidam Bypass Road'),
  ('2','','Ariyamangalam Main Road'),
  ('2','','Tanjore Main Road (Palpannai)'),
  ('2','','Kattur Main Road'),
  ('2','','Thiruverumbur Bazaar Street'),
  ('2','','Kailash Nagar 1st Cross'),
  ('3','','Golden Rock Railway Colony Main Road'),
  ('3','','Ponmalai Patti Main Road'),
  ('3','','Subramaniapuram 2nd Street'),
  ('3','','Crawford Colony Main Road'),
  ('3','','Edamalaipatti Pudur Road'),
  ('4','','Thillai Nagar 1st Cross Street'),
  ('4','','Cantonment Williams Road'),
  ('4','','Tennur High Road'),
  ('4','','KK Nagar Main Road'),
  ('4','','Bharathidasan Salai'),
  ('5','','Woraiyur Salai Road'),
  ('5','','Puthur High Road'),
  ('5','','Vayalur Road'),
  ('5','','Karumandapam Main Road'),
  ('5','','Ramalinga Nagar 1st Main Road');
