-- Keep the product and line quantity when archiving detaches the grocery item.
ALTER TABLE shopping_private.purchases
  ADD COLUMN barcode text,
  ADD COLUMN quantity text,
  ADD COLUMN unit text;

UPDATE shopping_private.purchases AS p
SET barcode = g.barcode, quantity = g.quantity, unit = g.unit
FROM public.grocery_items AS g
WHERE g.family_id = p.family_id AND g.id = p.item_id;

ALTER TABLE shopping_private.recurring_items ADD COLUMN barcode text;
