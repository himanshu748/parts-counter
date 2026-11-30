MATCH (selected:Kit {id: $kit})-[:STOCKED_WITH]->(item:Item)<-[:STOCKED_WITH]-(other:Kit)
WHERE item.id IN $items AND other.id <> selected.id
OPTIONAL MATCH (r:Reservation)-[:HOLDS]->(item)
RETURN item.id AS item, other.id AS kit, other.name AS name,
       r.id AS held_by ORDER BY item.id, other.name, other.id
