MATCH (k:Kit {id: $kit})-[r:HAS_HOST|REQUIRES|STOCKED_WITH]->(n)
RETURN k.id AS source, 'Kit' AS source_label, coalesce(k.name, k.id) AS source_name,
       type(r) AS rel, n.id AS target, labels(n)[0] AS target_label, coalesce(n.name, n.id) AS target_name
UNION
MATCH (:Kit {id: $kit})-[:STOCKED_WITH]->(i:Item)-[r:INSTANCE_OF]->(m:Model)
RETURN i.id AS source, 'Item' AS source_label, i.id AS source_name,
       type(r) AS rel, m.id AS target, 'Model' AS target_label, coalesce(m.name, m.id) AS target_name
UNION
MATCH (:Kit {id: $kit})-[:HAS_HOST]->(:Model)<-[:FOR_HOST]-(a:Approval)
MATCH (a)-[r:FOR_PART|FOR_HOST|PROVIDES|NEEDS_ADAPTER]->(n)
RETURN a.id AS source, 'Approval' AS source_label, coalesce(a.summary, a.id) AS source_name,
       type(r) AS rel, n.id AS target, labels(n)[0] AS target_label, coalesce(n.name, n.id) AS target_name
UNION
MATCH (:Kit {id: $kit})-[:STOCKED_WITH]->(i:Item)<-[r:HOLDS]-(res:Reservation)
RETURN res.id AS source, 'Reservation' AS source_label, res.id AS source_name,
       type(r) AS rel, i.id AS target, 'Item' AS target_label, i.id AS target_name
UNION
MATCH (k:Kit {id: $kit})-[:STOCKED_WITH]->(i:Item)<-[r:STOCKED_WITH]-(o:Kit)
WHERE o.id <> k.id
RETURN o.id AS source, 'Kit' AS source_label, coalesce(o.name, o.id) AS source_name,
       type(r) AS rel, i.id AS target, 'Item' AS target_label, i.id AS target_name
