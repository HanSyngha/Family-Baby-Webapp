[out:json][timeout:180];
(
relation["natural"="water"]["name"~"Reservoir|Lake|Pond"](1.15,103.59,1.48,104.10);way["natural"="water"]["name"~"Reservoir"](1.15,103.59,1.48,104.10);relation["leisure"="nature_reserve"](1.15,103.59,1.48,104.10);way["aeroway"="aerodrome"](1.15,103.59,1.48,104.10);relation["aeroway"="aerodrome"](1.15,103.59,1.48,104.10);
);
out body; >; out skel qt;
