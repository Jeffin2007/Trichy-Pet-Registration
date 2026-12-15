-- ============================================================================
-- Official Tiruchirappalli City Municipal Corporation Zones, Wards & Streets
-- PostgreSQL 14+ Seed Script (Safe & Idempotent)
-- ============================================================================

INSERT INTO zones (zone_id, zone_name) VALUES
  ('1', 'Zone 1 — Srirangam'),
  ('2', 'Zone 2 — Ariyamangalam'),
  ('3', 'Zone 3 — Ponmalai'),
  ('4', 'Zone 4 — K. Abishekapuram'),
  ('5', 'Zone 5 — Thiruverumbur')
ON CONFLICT (zone_id) DO NOTHING;

-- Exact 65 Ward-to-Zone mapping for Tiruchirappalli City Municipal Corporation
INSERT INTO wards (ward_no, zone_id) VALUES
  -- Zone 1
  (1,'1'),(2,'1'),(3,'1'),(4,'1'),(5,'1'),(6,'1'),(7,'1'),(12,'1'),(13,'1'),(14,'1'),(15,'1'),(19,'1'),(21,'1'),
  -- Zone 2
  (17,'2'),(18,'2'),(20,'2'),(30,'2'),(31,'2'),(32,'2'),(33,'2'),(34,'2'),(47,'2'),(48,'2'),(49,'2'),(50,'2'),(59,'2'),
  -- Zone 3
  (16,'3'),(35,'3'),(36,'3'),(37,'3'),(38,'3'),(39,'3'),(40,'3'),(41,'3'),(42,'3'),(43,'3'),(44,'3'),(45,'3'),(46,'3'),
  -- Zone 4
  (51,'4'),(52,'4'),(53,'4'),(54,'4'),(56,'4'),(57,'4'),(58,'4'),(60,'4'),(61,'4'),(62,'4'),(63,'4'),(64,'4'),(65,'4'),
  -- Zone 5
  (8,'5'),(9,'5'),(10,'5'),(11,'5'),(22,'5'),(23,'5'),(24,'5'),(25,'5'),(26,'5'),(27,'5'),(28,'5'),(29,'5'),(55,'5')
ON CONFLICT (ward_no) DO NOTHING;

-- Default Streets per Zone (ward_no = 0 indicates zone-wide default street)
INSERT INTO streets (zone_id, ward_no, street_name, created_by) VALUES
  ('1', 0, 'Ammamandapam Road (Srirangam)', 'system'),
  ('1', 0, 'South Chitra Street (Srirangam)', 'system'),
  ('1', 0, 'North Devi Street (Srirangam)', 'system'),
  ('1', 0, 'Gandhi Road (Srirangam)', 'system'),
  ('1', 0, 'Thiruvanaikovil Trunk Road', 'system'),
  ('1', 0, 'Vellithirumutham Main Road', 'system'),
  ('2', 0, 'Ariyamangalam Kamarajar Nagar', 'system'),
  ('2', 0, 'Melapudur Main Road', 'system'),
  ('2', 0, 'Palakkarai Main Road', 'system'),
  ('2', 0, 'Subramaniapuram 2nd Street', 'system'),
  ('2', 0, 'Tanjore Main Road (Ariyamangalam)', 'system'),
  ('2', 0, 'Sangiliyandapuram Main Road', 'system'),
  ('3', 0, 'Ponmalai Golden Rock Main Road', 'system'),
  ('3', 0, 'Gundur Main Road', 'system'),
  ('3', 0, 'Kajamalai Colony Road', 'system'),
  ('3', 0, 'Senthaneerpuram Main Road', 'system'),
  ('3', 0, 'TVS Tolgate Road', 'system'),
  ('3', 0, 'Khajamalai 1st Cross', 'system'),
  ('4', 0, 'Thillai Nagar 1st Cross Street', 'system'),
  ('4', 0, 'Thillai Nagar Main Road', 'system'),
  ('4', 0, 'Salai Road (Woraiyur)', 'system'),
  ('4', 0, 'Cantonment Williams Road', 'system'),
  ('4', 0, 'Anna Nagar Main Road (Tennur)', 'system'),
  ('4', 0, 'KK Nagar 3rd Main Road', 'system'),
  ('4', 0, 'Vayalur Road (Puthur)', 'system'),
  ('5', 0, 'Thiruverumbur BHEL Main Road', 'system'),
  ('5', 0, 'Kailasapuram Township Road', 'system'),
  ('5', 0, 'Kattur Main Road', 'system'),
  ('5', 0, 'Pappakurichi Main Road', 'system'),
  ('5', 0, 'Ellakudi Main Road', 'system'),
  ('5', 0, 'Navalpattu Main Road', 'system')
ON CONFLICT (zone_id, ward_no, street_name) DO NOTHING;
