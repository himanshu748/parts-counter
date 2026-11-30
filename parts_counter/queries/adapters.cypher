MATCH (:Kit {id: $kit})-[:STOCKED_WITH]->(item:Item)-[:INSTANCE_OF]->(:Model {id: $model})
RETURN item.id AS id, EXISTS { MATCH (:Reservation)-[:HOLDS]->(item) } AS held
ORDER BY item.id
