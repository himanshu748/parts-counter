MATCH (k:Kit {id: $kit})-[:HAS_HOST]->(host:Model),
      (k)-[:REQUIRES]->(capability:Capability),
      (k)-[:STOCKED_WITH]->(item:Item)-[:INSTANCE_OF]->(part:Model {role: 'capture'}),
      (approval:Approval)-[:FOR_PART]->(part),
      (approval)-[:FOR_HOST]->(host),
      (approval)-[:PROVIDES]->(capability)
OPTIONAL MATCH (approval)-[:NEEDS_ADAPTER]->(adapter:Model)
RETURN approval.id AS approval, approval.route AS route, approval.evidence AS evidence,
       approval.summary AS summary, part.name AS part, item.id AS capture,
       host.name AS host, capability.name AS capability,
       adapter.id AS adapter_model, adapter.name AS adapter_name,
       EXISTS { MATCH (:Reservation)-[:HOLDS]->(item) } AS capture_held
ORDER BY approval.id, item.id
