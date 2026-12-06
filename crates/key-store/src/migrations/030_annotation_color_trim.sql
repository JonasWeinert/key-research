-- Migration 027 copied a payload's colour into `color` untrimmed (" blue "), while reading
-- trims it, so filtering or recolouring by "blue" missed the row. Libraries that already ran
-- 027 get the column trimmed here, blank and "yellow" as the default, as 027 now does.
UPDATE annotations SET color = CASE WHEN trim(color, ' ' || char(9) || char(10) || char(13)) IN ('', 'yellow') THEN 'orange' ELSE trim(color, ' ' || char(9) || char(10) || char(13)) END
WHERE color <> trim(color, ' ' || char(9) || char(10) || char(13));
