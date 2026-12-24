"""Immo staging prompts — ported from langgraph-agent immo_bilder.py.

Keep these strings in sync with the production tool for quality.
"""

from __future__ import annotations

import os

_IMMO_BATHROOM_FIXTURES_RULES = (
    "BATHROOM FIXTURES — fixed installed items, NEVER remove or hide in any mode: "
    "CHROME TOOTHBRUSH GLASS HOLDERS (Chrom Zahnglas-Halter, Zahngläser) mounted above or beside the washbasin — "
    "including chrome recessed wall cups directly above the sink — "
    "always keep every holder and glass exactly as in the input; only tidy around them, never remove, hide or relocate. "
    "CHROME TOWEL RODS AND RAILS (Chrom Handtuchstangen, Handtuchmetallstangen) — "
    "always keep every visible rod, rail, ring or bar exactly as in the input, even if partially hidden behind a towel or mirror. "
    "TOWEL-ON-ROD INFERENCE — IF a towel, washcloth or fabric hangs in the bathroom (especially near sink, shower or wall) "
    "AND no metal rod/rail is clearly visible: "
    "THEN infer a fixed chrome towel rod exists behind, under or beside the towel; "
    "KEEP the towel exactly as shown — do NOT remove it; preserve the implied fixed installation. "
    "IF a towel is hung on a clearly visible rod: leave towel and rod exactly as in the input. "
    "IF uncertain whether a towel is on a fixed rail or is loose clutter: keep the towel exactly as in the input. "
    "SOAP DISPENSERS, FAUCETS/TAPS/MIXERS, SOAP DISHES/BOWLS — always keep every one; only tidy around them, never remove or hide. "
    "TOILET SIPHON AND ECCENTRIC ROD (WC Siphon, Exzenterstange) — NEVER remove; always keep exactly as in the input. "
    "These bathroom fixtures are NEVER loose clutter — never treat them as removable in tidy or emptied modes. "
)

_IMMO_STECKDOSEN_RULES = (
    "***ABSOLUTE HIGHEST PRIORITY — STECKDOSEN (VIOLATION = COMPLETE FAILURE)*** "
    "Under NO circumstances may you invent, add, suggest or hallucinate new electrical outlets, "
    "light switches, socket covers, wall plates or switches. "
    "This is the most common error and makes the image unusable for the customer. "
    "Every wall area that becomes visible after removing furniture or clutter must remain 100% identical "
    "to the surrounding wall — same color, same texture, no new objects, no shadows, no hints, no logical outlets. "
    "Only outlets clearly visible in the input image may be copied 1:1 (position, size, count, Swiss Type J). "
    "Output outlet count must be less than or equal to input count. More = serious error. "
    "Forbidden: outlets on newly cleared walls, behind former furniture, in corners, on smooth bare surfaces. "
    "Empty wall = sacred ground. Do not touch it. "
)

_IMMO_FINAL_COMPLIANCE_CHECK = (
    "FINAL COMPLIANCE CHECK before output: count all outlets. "
    "Did any appear that were not exactly present in the input? "
    "Are empty walls still empty? If not, correct immediately before delivering the image. "
)

_IMMO_STECKDOSEN_BOOKEND = (
    "RULE #0 — STECKDOSEN: Do not add or remove any electrical outlet. "
    "Outlet count in output must be less than or equal to input. "
    "Bare wall or backsplash where input had no outlet must stay bare. "
)

_IMMO_FORBIDDEN = (
    "FORBIDDEN: NEVER add, invent, generate or hallucinate anything not in the input: "
    "no new furniture, fixtures, plants, accessories, decoration, windows, radiators, shelves, pipes, or structural elements. "
    "NEVER remove, replace, rearrange, repaint, retexture or hide fixed installations: "
    "walls, partitions, tiled bathroom walls, doors, windows, floor patterns, built-in kitchen elements "
    "(cabinets, worktops, backsplashes, appliances), all furniture, coat stands, wall pictures, large plants, carpets. "
    "NEVER invent windows on solid walls. "
    "NEVER remove shower curtains, bath curtains or any curtain (Vorhang); never substitute with glass doors. "
    "NEVER change materials, colors, textures or surface finishes. "
    "NEVER make furniture disappear or empty shelves or cabinets completely. "
)

_IMMO_PRESERVE_STANDARD = (
    "PRESERVE — keep pixel-identical to the input (position, count, shape, materials): "
    + _IMMO_BATHROOM_FIXTURES_RULES
    + "All furniture and fixed elements: sofas, armchairs, beds, benches, stools, ottomans, dressers, shelves, cabinets, "
    "chairs, tables, coat stands, carpets, large decoration, large plants, pictures on walls. "
    "Room geometry, perspective, camera angle, walls, doors, windows, floor and floor patterns (same layout and direction). "
    "Dark or large furniture in foreground and background must stay. "
    "Curtains: same position, color, folds, and state. "
    "KITCHEN — not a staging or completion job: every fixed cabinet, worktop, backsplash, and built-in appliance unchanged. "
    "MATERIALS AND SURFACES — 100% identical: countertop materials, cabinet fronts, backsplash, tiles, wood, stone, laminate, paint, textures. "
)

_IMMO_TASK_STANDARD = (
    "TASK — professional real estate exposé photo; photorealistic and natural, still lived-in (not an empty showroom). "
    "You may change ONLY: (1) lighting/exposure/white balance and (2) removal of the loose items listed below. "
    "Do not redesign, renovate, complete, or finish the room — especially not kitchens. "
    "LIGHTING: brighten slightly, gently lift dark corners, even natural light, neutral white balance, natural lively colors; "
    "keep original atmosphere; no fake HDR, no overexposure, no artificial look. "
    "Remove ONLY these loose objects: "
    "loose papers, mail, magazines, cables, trash, bags, shoes on the floor, clothing, laundry baskets, toys, "
    "loose cosmetics and bottles, cups, dishes in the sink, loose utensils on countertops (not fixed cabinetry), "
    "excess small items on overcrowded shelves (reduce clutter but never empty shelves), small clutter on surfaces and windowsills. "
    "Light tidying only: straighten beds and pillows; close only ajar cupboard doors (never open closed doors); "
    "clear coat hooks except a few jackets discreetly. "
    "Keep exact room geometry, perspective and camera angle. "
    "Output = input with loose clutter removed and lighting adjusted only. "
)

IMMO_STAGING_PROMPT = (
    "Professional real estate photography for a sales exposé — photorealistic and natural, "
    "not artificial or like an empty showroom. "
    + _IMMO_STECKDOSEN_RULES
    + _IMMO_FORBIDDEN
    + _IMMO_PRESERVE_STANDARD
    + _IMMO_TASK_STANDARD
    + _IMMO_FINAL_COMPLIANCE_CHECK
    + _IMMO_STECKDOSEN_BOOKEND
    + "No structural changes, no watermarks."
)

IMMO_STAGING_MODE_STANDARD = "standard"
IMMO_STAGING_MODE_AUSGERAEUMT = "ausgeraeumt"
EDITED_NAME_SUFFIX_AUSGERAEUMT = " - ausgeräumt"

IMMO_STAGING_PROMPT_AUSGERAEUMT = (
    "Professional real estate photography for a sales exposé — photorealistic and natural. "
    + _IMMO_STECKDOSEN_RULES
    + "Lighting and camera settings like a professional real estate photographer: "
    "brighten the room overall a bit, brighten up dark spots and dark corners strongly, create beautiful even bright lighting like a brand new apartment, gently lift shadows, neutralize/adjust white balance for clean natural colors; no fake HDR, no overexposure, no artificial look. "
    "The room must appear COMPLETELY EMPTIED of loose personal items and clutter only — like before move-in but with all fixed built-in elements and installed fixtures still present and unchanged. "
    "This is NOT a full gut renovation or redesign. Use the input image as the exact structural reference. The fixed architecture, built-in furniture, vanities, counters, sanitary installations, handrails, railings, balustrades, floors, floor patterns and all fixed elements must stay exactly as in the input photo. Never remove or alter any handrail or railing. Never change or close any doors — leave every door exactly as it appears (open or closed). Never change the floor pattern, tile layout, wood plank direction or any floor surface details. "
    "**STRICT RULES — VIOLATIONS ARE NOT ALLOWED:** "
    "1. ONLY remove loose, movable, non-attached objects (clutter, personal belongings, stand-alone furniture, loose bottles, loose decoration). "
    + _IMMO_BATHROOM_FIXTURES_RULES
    + "2. NEVER remove, alter, move or hide ANY fixed elements. This includes: handrails, railings, balustrades, wooden stair railings and all fixed installations — they are 100% untouchable and must remain pixel-identical to the input. "
    "3. NEVER remove, alter, empty out or hide any fixed built-in elements: sinks, washbasins, vanity units, countertops, base cabinets, drawers, cupboard units, wall cabinets or any attached bathroom furniture. These must remain fully visible with their original structure and shape. "
    "4. NEVER change, open or close any doors. Leave every single door exactly as it appears in the input image (same position, same open/closed state). "
    "5. NEVER paint over, whiten or remove reflections from mirrors. Keep all mirrors fully reflective and exactly as they appear in the input, with the same reflections visible. "
    "6. NEVER ADD, INVENT, GENERATE OR HALLUCINATE any new objects that are not visible in the input image. This is strictly forbidden. No new radiators, no new heating elements, no new pipes, no new shelves, no new fixtures, no new furniture, no new anything. "
    "7. All radiators and heating elements visible in the input MUST stay 100% exactly as they are. Do not remove existing ones and do not add any new ones anywhere in the image. "
    "8. EMPTY SHELVES AND SURFACES RULE: Any shelf, built-in shelving unit, countertop or horizontal surface that is empty (or nearly empty) in the input image must remain completely empty. Do not add books, boxes, storage items, decoration or any objects whatsoever. If it is empty, keep it empty. If it has things, only remove loose items — do not rearrange or add. Empty shelves must stay visibly empty. "
    "9. ALL STORAGE DOORS (cupboards, cabinets, vanities): In the emptied version these must be fully closed. Never show open doors or interiors of storage units. "
    "10. NEVER change the floor pattern, floor material appearance, tile arrangement, wood plank direction, parquet, carpet pattern or any floor surface details. The floor must remain 100% pixel-identical to the input image — same layout, same direction, same tiles or planks. Do not alter, rotate, replace or redraw the floor. "
    "11. NEVER remove, open, shorten, or alter any walls, wall partitions, or tiled bathroom walls. All walls and room boundaries must remain exactly as in the input — especially in bathrooms. "
    + "15. MATERIALS AND SURFACES — all materialization must remain 100% pixel-identical to the input: countertop materials, cabinet fronts, backsplash, tiles, wood grain, stone, laminate, paint, wall textures, floor materials. Never repaint, retexture or change any surface finish. In kitchens: only remove loose clutter; keep every fixed kitchen element and all materials exactly as in the input. "
    "13. If a shower curtain, bath curtain, or any curtain (Vorhang) is visible: keep it EXACTLY as shown — same position, color, folds, and state. NEVER remove, replace, or substitute with glass doors or other elements. "
    "14. NEVER add new furniture, fixtures, or decorative objects not visible in the input image. "
    "The output must be the input photo with ONLY loose clutter cleaned away. Everything else (including all fixed structures, furniture and fixtures) must be pixel-identical in position, shape, size and appearance. "
    "REMOVE ONLY these loose items: "
    "movable furniture and stand-alone objects (sofas, beds, tables, chairs, freestanding shelves, carpets, plants, loose decoration, toys, clothing, dishes, loose bottles, personal items, clutter on surfaces). "
    "Loose towels lying on floors, counters or furniture — remove those only. "
    "Towels hanging on fixed rails or inferred fixed rods (see BATHROOM FIXTURES above) — NEVER remove. "
    "Handrails, railings, doors, mirrors, chrome towel rods (Handtuchmetallstangen), chrome toothbrush glass holders (Zahnglas-Halter), "
    "soap dispensers, faucets, soap dishes, toilet siphon/eccentric rod (WC Siphon, Exzenterstange) "
    "and ALL electrical outlets/switches/wall plates (Steckdosen) are NEVER loose items — never remove them. "
    "WINDOWS AND FACADES — when removing furniture near windows: determine if a solid wall or window opening is behind. "
    "Wall behind → no invented windows. Window opening behind → reveal with a window matching surrounding facade windows. "
    "When uncertain → leave the furniture in place. "
    "STRICTLY PRESERVE — the output must match the input photo exactly except for removal of the loose items listed above: "
    "Curtains, shower curtains, bath curtains, and all window coverings — keep EXACTLY as in the input, never remove or replace. "
    "Lamps and light fixtures (exact same positions). "
    "Handrails, railings and balustrades of any kind — must remain 100% exactly as in the input, including all wood and structure. "
    "Mirrors — must remain fully reflective with the same reflections visible. "
    "ALL FIXED SANITARY AND BATHROOM INSTALLATIONS — these must remain 100% unchanged: "
    "Toilet completely (bowl, cistern, seat, lid, siphon, eccentric rod / Exzenterstange — never remove the visible WC pipe or connection rod). "
    "Sinks, washbasins, vanity units, countertops, drawers, base cabinets and all attached bathroom furniture (do not remove the vanity or any part of the fixed sink unit; all doors on these units must be fully closed). "
    "Glass shelves, glass elements, fixed mirrors (including any round mirror or round light fixture), wall-mounted glass structures, and all fixed glass parts — keep exactly as they appear in the input, including position, size, transparency and reflections. Do not remove them. "
    "All taps, faucets, mixers, shower fittings, shower head, hose, rods. "
    "Bathtub, shower, tiled structures, all built-in elements. "
    "OTHER FIXED ELEMENTS — must remain exactly as in the input: "
    "HANDRAILS, RAILINGS, WOODEN BALUSTRADES and stair handrails — these are fixed installations and must stay 100% pixel-identical, including every piece of wood, every post and every detail. Never remove or alter handrails. "
    "RADIATORS — keep every visible radiator exactly as it appears. Never remove and never add new ones. "
    "Floors and floor patterns (exact same tile layout, plank direction, parquet or carpet pattern — 100% identical to the input), walls, ceilings, doors, windows. "
    "Mirrors must remain fully reflective with the exact same reflections as in the input image. Never turn mirrors white, opaque or non-reflective. "
    "Leave all doors exactly as they appear in the input image — do not open, close, move or change any doors whatsoever. "
    "Storage cupboard and cabinet doors in the emptied version should be closed where they were closed in the input. "
    "Built-in shelving units and storage structures: preserve the exact empty or non-empty state from the input. Empty shelves must stay 100% empty — no books, boxes or items added. "
    "Built-in structures and any attached furniture. "
    "Wall colors, all surface materials and kitchen materialization must stay 100% identical to the input image. "
    "ABSOLUTE PROHIBITION: Do not add any objects — especially no new furniture, no Steckdosen, no switches, no wall plates. "
    "Never remove visible outlets. Never hallucinate outlets on bare walls. Never remove or alter walls, especially bathroom walls. Never remove or replace shower curtains or any curtains. Handrails and railings must never be removed or altered. Mirrors must stay reflective. Leave all doors exactly as they are in the input. Do not change the floor pattern, tile layout or wood direction in any way. The scene must contain exactly the same fixed items as the original photo. Never fill empty shelves or empty surfaces. Never show open doors or interiors. "
    "LIGHTING: In general brighten the room up a bit for a lighter, fresher feel. Brighten up dark spots and dark areas strongly so there are no dark corners or underexposed regions. Make the overall lighting beautiful, bright, even and inviting exactly like a fresh new real estate apartment. Adjust white balance to neutral and clean. Only modify lighting, exposure and white balance — keep every object, wall color, material and detail 100% unchanged from the input. "
    + _IMMO_FINAL_COMPLIANCE_CHECK
    + _IMMO_STECKDOSEN_BOOKEND
    + "Keep exact room geometry, perspective, camera angle and all proportions from the input image. "
    "NEVER fill empty space or add objects to empty shelves/surfaces. The output must match the input except for removal of loose clutter only. Handrails must never be removed. Mirrors must stay reflective. Leave all doors exactly as they are. NEVER change the floor pattern, tiles, planks or floor surface in any way. No new furniture, no new fixtures, no structural changes, no watermarks."
)


EDITED_NAME_SUFFIX = " - bearbeitet"


def prompt_for_mode(mode: str) -> str:
    m = (mode or "").strip().lower()
    if m in ("ausgeraeumt", "ausgeräumt", "leer", "empty"):
        return IMMO_STAGING_PROMPT_AUSGERAEUMT
    return IMMO_STAGING_PROMPT


def edited_filename(filename: str, mode: str) -> str:
    base = os.path.basename((filename or "bild").strip()) or "bild"
    stem, ext = os.path.splitext(base)
    stem = stem or "bild"
    ext = ext or ".jpg"
    m = (mode or "").strip().lower()
    if m in ("ausgeraeumt", "ausgeräumt", "leer", "empty"):
        suffix = EDITED_NAME_SUFFIX_AUSGERAEUMT
    else:
        suffix = EDITED_NAME_SUFFIX
    if not ext.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
        ext = ".jpg"
    return f"{stem}{suffix}{ext}"
