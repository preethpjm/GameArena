
from fastapi import FastAPI, HTTPException, Query, Body
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Optional, List
import time
import random
import threading
from copy import deepcopy

# FastAPI runs sync `def` endpoints on a threadpool, so several requests can
# touch the same in-memory game dict concurrently. Every game gets its own
# lock and every handler that mutates state acquires it. This is what was
# causing the intermittent "blank screen" in Scribble: two overlapping
# requests could both run _start_round()/_advance() at once and leave the
# game mid-mutation (e.g. strokes cleared but round not yet incremented,
# or two rounds started back to back) for whichever client polled next.

app = FastAPI(title="Game Arena API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

PLAYER_TIMEOUT_SECONDS = 60

# Shared presence
PRESENCE = {}  # name -> last_seen timestamp

def _active_players() -> list[str]:
    now = time.time()
    stale = [n for n, t in PRESENCE.items() if now - t >= PLAYER_TIMEOUT_SECONDS]
    for n in stale:
        del PRESENCE[n]
    return sorted(PRESENCE.keys())

@app.post("/heartbeat")
def heartbeat(player: Optional[str] = Query(None), body: Optional[dict] = Body(None)):
    name = player or (body or {}).get("player")
    if not name or not name.strip():
        raise HTTPException(status_code=400, detail="player is required")
    PRESENCE[name.strip()] = time.time()
    return {"status": "ok"}

@app.get("/presence")
def get_presence():
    return {"players": _active_players()}

# ==================== Sudoku (unchanged) ====================
SUDOKU_BOARD = [
    [5, 3, 0, 0, 7, 0, 0, 0, 0], [6, 0, 0, 1, 9, 5, 0, 0, 0], [0, 9, 8, 0, 0, 0, 0, 6, 0],
    [8, 0, 0, 0, 6, 0, 0, 0, 3], [4, 0, 0, 8, 0, 3, 0, 0, 1], [7, 0, 0, 0, 2, 0, 0, 0, 6],
    [0, 6, 0, 0, 0, 0, 2, 8, 0], [0, 0, 0, 4, 1, 9, 0, 0, 5], [0, 0, 0, 0, 8, 0, 0, 7, 9],
]
SUDOKU = {"board": deepcopy(SUDOKU_BOARD), "last_move": None}

class SudokuMove(BaseModel):
    row: int = Field(ge=0, le=8)
    col: int = Field(ge=0, le=8)
    value: int = Field(ge=0, le=9)
    player: str = Field(min_length=1, max_length=24)

@app.get("/sudoku/state")
def sudoku_state():
    return SUDOKU

@app.post("/sudoku/move")
def sudoku_move(move: SudokuMove):
    if SUDOKU_BOARD[move.row][move.col] != 0:
        raise HTTPException(status_code=400, detail="That cell is one of the puzzle's original numbers.")
    SUDOKU["board"][move.row][move.col] = move.value
    SUDOKU["last_move"] = {"row": move.row, "col": move.col, "value": move.value, "player": move.player}
    PRESENCE[move.player] = time.time()
    return SUDOKU

# ==================== Tic-Tac-Toe (unchanged) ====================
def _fresh_tictactoe():
    return {"cells": [None] * 9, "players": {}, "turn": None, "winner": None}

TICTACTOE = _fresh_tictactoe()
WIN_LINES = [(0,1,2),(3,4,5),(6,7,8),(0,3,6),(1,4,7),(2,5,8),(0,4,8),(2,4,6)]

class TicTacToeJoin(BaseModel):
    player: str = Field(min_length=1, max_length=24)

class TicTacToeMove(BaseModel):
    cell: int = Field(ge=0, le=8)
    player: str = Field(min_length=1, max_length=24)

def _check_winner(cells, symbol):
    for a, b, c in WIN_LINES:
        if cells[a] and cells[b] and cells[c] and cells[a]["symbol"] == cells[b]["symbol"] == cells[c]["symbol"] == symbol:
            return True
    return False

@app.get("/tictactoe/state")
def tictactoe_state():
    return TICTACTOE

@app.post("/tictactoe/join")
def tictactoe_join(payload: TicTacToeJoin):
    game = TICTACTOE
    player = payload.player.strip()
    if player not in game["players"] and len(game["players"]) < 2:
        symbol = "X" if not any(p["symbol"] == "X" for p in game["players"].values()) else "O"
        game["players"][player] = {"symbol": symbol, "moves": []}
        if game["turn"] is None:
            game["turn"] = player
    PRESENCE[player] = time.time()
    return game

@app.post("/tictactoe/move")
def tictactoe_move(move: TicTacToeMove):
    game = TICTACTOE
    player = move.player.strip()
    if game["winner"]: raise HTTPException(400, "Round's over")
    if player not in game["players"]: raise HTTPException(400, "Join first")
    if len(game["players"]) < 2: raise HTTPException(400, "Waiting for second player")
    if game["turn"] != player: raise HTTPException(400, "Not your turn")
    if game["cells"][move.cell] is not None: raise HTTPException(400, "Square taken")

    info = game["players"][player]
    game["cells"][move.cell] = {"player": player, "symbol": info["symbol"]}
    info["moves"].append(move.cell)
    if len(info["moves"]) > 3:
        oldest = info["moves"].pop(0)
        game["cells"][oldest] = None

    if _check_winner(game["cells"], info["symbol"]):
        game["winner"] = player
    else:
        other = next(p for p in game["players"] if p != player)
        game["turn"] = other

    PRESENCE[player] = time.time()
    return game

@app.post("/tictactoe/reset")
def tictactoe_reset():
    global TICTACTOE
    keep = {p: {"symbol": info["symbol"], "moves": []} for p, info in TICTACTOE["players"].items()}
    first = next((p for p, i in keep.items() if i["symbol"] == "X"), None)
    TICTACTOE = {"cells": [None]*9, "players": keep, "turn": first, "winner": None}
    return TICTACTOE

# ==================== Scribble (improved) ====================
WORDS = [
    # Animals
    "dog", "cat", "elephant", "giraffe", "lion", "tiger", "zebra", "monkey", "panda",
    "kangaroo", "penguin", "dolphin", "shark", "octopus", "butterfly", "spider",
    "snake", "frog", "rabbit", "horse", "cow", "pig", "sheep", "chicken", "duck",
    "owl", "eagle", "parrot", "bee", "ant", "snail", "turtle", "crab", "whale",
    "bear", "fox", "wolf", "deer", "squirrel", "hedgehog", "camel", "buffalo",
    "dinosaur", "dragon", "unicorn", "koala", "sloth", "otter", "raccoon",
    "flamingo", "peacock", "seahorse", "starfish", "jellyfish", "goat", "donkey",
    "hamster", "mouse", "rat", "bat", "gorilla", "chimpanzee", "rhino",
    "hippopotamus", "crocodile", "alligator", "seal", "walrus", "lobster",
    "shrimp", "turkey", "rooster", "ladybug", "grasshopper", "firefly",

    # Food
    "pizza", "burger", "hotdog", "sandwich", "taco", "burrito", "sushi", "ramen",
    "pasta", "spaghetti", "lasagna", "rice", "noodles", "donut", "cookie",
    "cupcake", "cake", "ice cream", "waffle", "pancake", "popcorn", "apple",
    "banana", "orange", "grapes", "watermelon", "pineapple", "strawberry",
    "blueberry", "cherry", "pear", "peach", "kiwi", "mango", "coconut", "lemon",
    "lime", "broccoli", "carrot", "corn", "potato", "tomato", "mushroom",
    "onion", "garlic", "egg", "bacon", "cheese", "bread", "croissant",
    "pretzel", "coffee", "tea", "milk", "milkshake", "juice",

    # Vehicles
    "car", "truck", "bus", "train", "motorcycle", "bicycle", "scooter",
    "skateboard", "roller skates", "airplane", "helicopter", "rocket", "boat",
    "ship", "submarine", "canoe", "kayak", "tractor", "bulldozer", "ambulance",
    "fire truck", "police car", "taxi", "race car", "monster truck", "spaceship",
    "hot air balloon", "parachute",

    # Nature
    "tree", "flower", "rose", "sunflower", "cactus", "grass", "leaf", "mountain",
    "volcano", "river", "lake", "ocean", "beach", "island", "desert", "forest",
    "waterfall", "cave", "cloud", "rain", "snow", "snowflake", "snowman",
    "rainbow", "sun", "moon", "star", "planet", "comet", "meteor", "lightning",
    "tornado", "hurricane", "wind", "fire", "campfire",

    # Buildings
    "house", "castle", "skyscraper", "school", "hospital", "church", "barn",
    "windmill", "lighthouse", "bridge", "tower", "tent", "igloo", "pyramid",
    "factory", "airport", "stadium", "library", "museum", "restaurant",

    # Objects
    "chair", "table", "bed", "sofa", "lamp", "clock", "mirror", "television",
    "computer", "laptop", "keyboard", "mouse", "phone", "camera", "headphones",
    "microphone", "book", "pencil", "pen", "eraser", "paintbrush", "scissors",
    "hammer", "screwdriver", "wrench", "ladder", "umbrella", "backpack",
    "glasses", "candle", "lightbulb", "key", "lock", "gift", "balloon",
    "compass", "magnet", "flashlight", "binoculars", "telescope", "microscope",
    "battery", "battery charger", "wallet", "coin", "money",

    # Clothing
    "shirt", "pants", "shorts", "dress", "jacket", "coat", "hat", "cap",
    "helmet", "shoe", "boot", "sock", "glove", "scarf", "tie", "belt",
    "crown", "ring", "necklace", "bracelet", "watch",

    # Sports
    "soccer ball", "basketball", "football", "baseball", "tennis racket",
    "golf club", "bowling ball", "bowling pin", "volleyball", "hockey stick",
    "cricket bat", "badminton racket", "ping pong paddle", "skis",
    "snowboard", "surfboard", "kite", "medal", "trophy", "dumbbell",

    # Music
    "guitar", "piano", "drum", "violin", "trumpet", "flute", "saxophone",
    "harp", "microphone", "speaker", "radio",

    # Fantasy
    "dragon", "wizard", "witch", "ghost", "zombie", "vampire", "werewolf",
    "alien", "robot", "superhero", "pirate", "ninja", "knight", "princess",
    "king", "queen", "mermaid", "fairy", "angel", "devil", "monster",
    "genie", "phoenix", "griffin", "cyclops", "spaceship",

    # Jobs
    "doctor", "nurse", "teacher", "chef", "farmer", "pilot", "firefighter",
    "police officer", "astronaut", "scientist", "artist", "musician",
    "construction worker", "mechanic", "detective", "magician",

    # Places
    "zoo", "park", "playground", "farm", "jungle", "city", "village",
    "shopping mall", "movie theater", "circus", "aquarium", "bakery",
    "cafe", "hotel", "gas station",

    # Household
    "toothbrush", "toothpaste", "soap", "shampoo", "towel", "bucket", "broom",
    "vacuum cleaner", "washing machine", "refrigerator", "oven", "microwave",
    "toaster", "blender", "fan", "air conditioner",

    # Emotions & Actions
    "laughing", "crying", "sleeping", "running", "jumping", "dancing",
    "swimming", "reading", "writing", "singing", "climbing", "fishing",
    "digging", "painting", "driving", "flying", "hugging", "kissing",
    "thinking", "dreaming",

    # Miscellaneous
    "dice", "chess piece", "domino", "hourglass", "map", "treasure chest",
    "anchor", "rope", "chain", "feather", "footprint", "fingerprint",
    "shadow", "crystal ball", "magic wand", "treasure map", "stop sign",
    "traffic light", "fountain", "statue", "mailbox", "shopping cart",
    "ticket", "calendar", "notebook", "folder", "envelope", "stamp",
    "paper airplane", "origami", "puzzle", "rubber duck", "yo-yo",
    "kite", "slingshot", "boomerang"
]

ROUND_DURATION = 60
REVEAL_DURATION = 6
HINT_INTERVAL = 15
MAX_ROUNDS = 3

SCRIBBLE_LOCK = threading.Lock()
FIRST_GUESS_BONUS = 20

def _fresh_scribble():
    return {
        "phase": "waiting",
        "round": 0,
        "max_rounds": MAX_ROUNDS,
        "current_drawer": None,
        "word": None,
        "round_start": None,
        "reveal_until": None,
        "strokes": [],
        "guessed_this_round": [],   # ordered -> index0 guessed first
        "already_drawn": [],
        "scores": {},
        "guess_feed": [],
        "last_round_summary": None,
        # players who explicitly left back to the main page. They keep
        # their score and seat, they're just skipped for drawer picking /
        # "did everyone guess" checks until they come back.
        "left": set(),
    }

SCRIBBLE = _fresh_scribble()

def _scribble_active(game, include=None):
    """Players who are online AND haven't left this game's lobby."""
    online = set(_active_players())
    pool = [p for p in game["scores"] if p in online and p not in game["left"]]
    if include and include not in pool and include in game["scores"]:
        pool.append(include)
    return pool

def _pick_drawer(game):
    pool = _scribble_active(game) or list(game["scores"].keys())
    if not pool: return None
    not_yet = [p for p in pool if p not in game["already_drawn"]]
    candidates = not_yet or pool
    if game["current_drawer"] in candidates and len(candidates) > 1:
        candidates = [p for p in candidates if p != game["current_drawer"]]
    return random.choice(candidates)

def _start_round(game):
    drawer = _pick_drawer(game)
    if not drawer: return
    game["round"] += 1
    game["current_drawer"] = drawer
    game["already_drawn"].append(drawer)
    game["word"] = random.choice(WORDS)
    game["round_start"] = time.time()
    game["reveal_until"] = None
    game["strokes"] = []
    game["guessed_this_round"] = []
    game["last_round_summary"] = None

def _end_round(game, reason):
    placements = [{"player": p, "place": i + 1} for i, p in enumerate(game["guessed_this_round"])]
    game["last_round_summary"] = {
        "word": game["word"],
        "drawer": game["current_drawer"],
        "guessed": list(game["guessed_this_round"]),
        "placements": placements,
        "reason": reason,
    }
    game["phase"] = "reveal"
    game["reveal_until"] = time.time() + REVEAL_DURATION

def _advance(game):
    now = time.time()
    if game["phase"] == "waiting" and len(game["scores"]) >= 2:
        game["phase"] = "drawing"
        _start_round(game)
    elif game["phase"] == "drawing":
        if game["round_start"] is None:
            return
        remaining = [p for p in _scribble_active(game) if p != game["current_drawer"]]
        if remaining and all(p in game["guessed_this_round"] for p in remaining):
            _end_round(game, "all_guessed")
        elif now - game["round_start"] >= ROUND_DURATION:
            _end_round(game, "time_up")
    elif game["phase"] == "reveal":
        if now >= game["reveal_until"]:
            if game["round"] >= game["max_rounds"]:
                game["phase"] = "game_over"
            else:
                game["phase"] = "drawing"
                _start_round(game)

def _register(game, player):
    if player not in game["scores"]:
        game["scores"][player] = 0
    # Rejoining never wipes score/progress — it just clears the "left" flag
    # so drawer-picking and round-completion checks count them again.
    game["left"].discard(player)

def word_hint(word, elapsed):
    letters = list(word)
    alpha_pos = [i for i, c in enumerate(letters) if c.isalpha()]
    order = alpha_pos[:]
    random.Random(word).shuffle(order)
    reveal_count = min(max(0, len(order)-1), int(elapsed // HINT_INTERVAL))
    revealed = set(order[:reveal_count])
    return "".join(c if not c.isalpha() or i in revealed else "_" for i, c in enumerate(letters))

class ScribbleStroke(BaseModel):
    player: str = Field(min_length=1, max_length=24)
    points: List[List[float]]
    color: Optional[str] = '#232946'
    size: Optional[int] = 5
    erase: Optional[bool] = False

class ScribbleGuess(BaseModel):
    player: str = Field(min_length=1, max_length=24)
    guess: str = Field(min_length=1, max_length=60)

@app.get("/scribble/state")
def scribble_state(player: Optional[str] = Query(None)):
    game = SCRIBBLE
    with SCRIBBLE_LOCK:
        if player:
            _register(game, player.strip())
            PRESENCE[player.strip()] = time.time()
        _advance(game)

        now = time.time()
        is_drawer = bool(player) and player.strip() == game["current_drawer"]
        time_left = None
        word_display = None

        if game["phase"] == "drawing":
            elapsed = now - game["round_start"]
            time_left = max(0, round(ROUND_DURATION - elapsed))
            word_display = game["word"] if is_drawer else word_hint(game["word"], elapsed)
        elif game["phase"] == "reveal":
            time_left = max(0, round(game["reveal_until"] - now))
            word_display = game["word"]

        return {
            "phase": game["phase"],
            "round": game["round"],
            "max_rounds": game["max_rounds"],
            "current_drawer": game["current_drawer"],
            "is_drawer": is_drawer,
            "word_display": word_display,
            "time_left": time_left,
            "strokes": game["strokes"],
            "guessed_this_round": game["guessed_this_round"],
            "scores": game["scores"],
            "guess_feed": game["guess_feed"][-30:],
            "last_round_summary": game["last_round_summary"],
            "players_needed": max(0, 2 - len(game["scores"])),
            "left_players": sorted(game["left"]),
        }

@app.post("/scribble/leave")
def scribble_leave(player: str = Body(..., embed=True)):
    """Called when a player navigates back to the main page. Their score
    and hand of already-drawn/guessed state stay intact — they're just
    excluded from drawer picking and 'has everyone guessed' checks until
    they come back (which happens automatically the next time they poll
    /scribble/state for this game, in the same round or a later one)."""
    game = SCRIBBLE
    with SCRIBBLE_LOCK:
        p = player.strip()
        if p in game["scores"]:
            game["left"].add(p)
            if game["current_drawer"] == p and game["phase"] == "drawing":
                _end_round(game, "drawer_left")
        _advance(game)
    return {"status": "ok"}

@app.post("/scribble/stroke")
def scribble_stroke(stroke: ScribbleStroke):
    game = SCRIBBLE
    with SCRIBBLE_LOCK:
        player = stroke.player.strip()
        if game["phase"] != "drawing" or player != game["current_drawer"]:
            raise HTTPException(status_code=400, detail="You're not the current drawer.")
        game["strokes"].append({
            "points": stroke.points,
            "color": stroke.color,
            "size": stroke.size,
            "erase": stroke.erase,
        })
        PRESENCE[player] = time.time()
        return {"status": "ok"}

@app.post("/scribble/clear")
def scribble_clear(player: str = Body(..., embed=True)):
    game = SCRIBBLE
    with SCRIBBLE_LOCK:
        if game["phase"] != "drawing" or player.strip() != game["current_drawer"]:
            raise HTTPException(status_code=400, detail="You're not the current drawer.")
        game["strokes"] = []
        return {"status": "ok"}

@app.post("/scribble/guess")
def scribble_guess(payload: ScribbleGuess):
    game = SCRIBBLE
    with SCRIBBLE_LOCK:
        player = payload.player.strip()
        guess = payload.guess.strip()

        if game["phase"] != "drawing": raise HTTPException(400, "No round in progress")
        if player == game["current_drawer"]: raise HTTPException(400, "Can't guess your own word")
        if player in game["guessed_this_round"]: raise HTTPException(400, "Already guessed")

        PRESENCE[player] = time.time()
        _register(game, player)

        correct = guess.lower() == game["word"].lower()
        if correct:
            elapsed = time.time() - game["round_start"]
            points = max(10, round(100 * (1 - elapsed / ROUND_DURATION)))
            if not game["guessed_this_round"]:
                points += FIRST_GUESS_BONUS  # reward whoever guesses it first
            game["scores"][player] = game["scores"].get(player, 0) + points
            game["scores"][game["current_drawer"]] = game["scores"].get(game["current_drawer"], 0) + 10
            game["guessed_this_round"].append(player)
            game["guess_feed"].append({
                "player": player, "correct": True, "points": points,
                "place": len(game["guessed_this_round"]),
            })

            remaining = [p for p in _scribble_active(game) if p != game["current_drawer"]]
            if remaining and all(p in game["guessed_this_round"] for p in remaining):
                _end_round(game, "all_guessed")
        else:
            game["guess_feed"].append({"player": player, "correct": False, "text": guess})

        return {"correct": correct}

@app.post("/scribble/reset")
def scribble_reset():
    global SCRIBBLE
    with SCRIBBLE_LOCK:
        keep = list(SCRIBBLE["scores"].keys())
        SCRIBBLE = _fresh_scribble()
        for n in keep:
            SCRIBBLE["scores"][n] = 0
    return {"status": "ok"}

# ==================== Liar's Table ====================
# Bluffing / bang-or-blank game for 2-4 players. Rules implemented as
# specced: a Table card decides which Liar-deck card type is "Innocent"
# for the round (Jokers are always Innocent), everyone gets a 5-card hand,
# and on each turn a player either plays 1-3 cards face down or calls
# "LIAR" on the previous play. Whoever is proven wrong spins their
# Revolver (1 Lethal + 5 Blanks). Last player standing wins.

LIARS_LOCK = threading.Lock()
LIARS_TURN_SECONDS = 30
LIARS_REVEAL_SECONDS = 7.5
LIARS_MIN_PLAYERS = 2
LIARS_MAX_PLAYERS = 4

def _fresh_liars():
    return {
        "phase": "waiting",          # waiting -> playing -> round_end -> playing... -> game_over
        "players": [],               # seating order, fixed once the game starts
        "hands": {},                 # player -> [card,...]
        "revolvers": {},             # player -> [card,...] (front = next spin)
        "eliminated": set(),
        "away": set(),               # left to main menu mid-game; skipped, can rejoin
        "table_type": None,          # 'K' | 'Q' | 'A' for the current round
        "round_num": 0,
        "turn_order": [],            # non-eliminated players, recomputed each round
        "turn_idx": 0,
        "pile_count": 0,             # cards played face-down so far this turn-chain
        "last_play": None,           # {"player":..., "cards":[...]}
        "turn_deadline": None,
        "reveal_until": None,
        "reveal_info": None,         # shown during round_end
        "log": [],                   # human-readable event feed
        "winner": None,
        "next_round_starter": None,
    }

LIARS = _fresh_liars()
CARD_NAME = {"K": "King", "Q": "Queen", "A": "Ace", "J": "Joker"}

def _liars_log(game, text):
    game["log"].append({"t": time.time(), "text": text})
    game["log"] = game["log"][-40:]

def _liars_active_seats(game):
    """Non-eliminated players in seating order."""
    return [p for p in game["players"] if p not in game["eliminated"]]

def _liars_can_act(game, player):
    return player in game["turn_order"] and player not in game["eliminated"]

def _liars_next_idx(game, start_idx):
    order = game["turn_order"]
    n = len(order)
    if n == 0: return None
    for step in range(1, n + 1):
        idx = (start_idx + step) % n
        p = order[idx]
        if p not in game["eliminated"] and len(game["hands"].get(p, [])) > 0:
            return idx
    return None

def _liars_only_one_with_cards(game):
    holders = [p for p in game["turn_order"] if p not in game["eliminated"] and game["hands"].get(p)]
    return len(holders) == 1

def _new_liar_deck():
    deck = ["K"] * 6 + ["Q"] * 6 + ["A"] * 6 + ["J"] * 2
    random.shuffle(deck)
    return deck

def _new_revolver():
    deck = ["lethal"] + ["blank"] * 5
    random.shuffle(deck)
    return deck

LIARS_AWAY_GRACE_SECONDS = 4

def _liars_deadline(game, player):
    # An absent (away) player still gets their turn taken automatically,
    # but there's no reason to make everyone else wait the full 30s for
    # someone who isn't there — a short grace period keeps the table moving.
    seconds = LIARS_AWAY_GRACE_SECONDS if player in game["away"] else LIARS_TURN_SECONDS
    return time.time() + seconds

def _start_liars_round(game):
    game["round_num"] += 1
    game["table_type"] = random.choice(["K", "Q", "A"])
    deck = _new_liar_deck()
    active = _liars_active_seats(game)
    game["hands"] = {p: sorted([deck.pop() for _ in range(5)]) for p in active}
    game["turn_order"] = active
    starter = game["next_round_starter"] if game["next_round_starter"] in active else active[0]
    game["turn_idx"] = active.index(starter)
    game["pile_count"] = 0
    game["last_play"] = None
    game["reveal_info"] = None
    game["turn_deadline"] = _liars_deadline(game, starter)
    _liars_log(game, f"Round {game['round_num']}: table is {CARD_NAME[game['table_type']]}. {starter} starts.")

def _liars_eliminate_check(game):
    remaining = _liars_active_seats(game)
    if len(remaining) <= 1:
        game["phase"] = "game_over"
        game["winner"] = remaining[0] if remaining else None
        if game["winner"]:
            _liars_log(game, f"{game['winner']} is the last one standing and wins the table!")
        return True
    return False

def _liars_spin(game, player):
    revolver = game["revolvers"].setdefault(player, _new_revolver())
    if not revolver:
        revolver = _new_revolver()
        game["revolvers"][player] = revolver
    result = revolver.pop(0)
    eliminated = result == "lethal"
    if eliminated:
        game["eliminated"].add(player)
    return result, eliminated

def _liars_resolve_call(game, caller):
    play = game["last_play"]
    accused = play["player"]
    cards = play["cards"]
    had_liar = any(c != "J" and c != game["table_type"] for c in cards)
    loser = accused if had_liar else caller
    result, eliminated = _liars_spin(game, loser)

    if had_liar:
        _liars_log(game, f"{caller} called LIAR on {accused} — caught! ({', '.join(CARD_NAME[c] for c in cards)})")
    else:
        _liars_log(game, f"{caller} called LIAR on {accused} — wrong, it was all {CARD_NAME[game['table_type']]}/Joker!")
    if eliminated:
        _liars_log(game, f"{loser} spun the chamber... LETHAL. {loser} is out.")
    else:
        _liars_log(game, f"{loser} spun the chamber... blank. {loser} breathes again.")

    game["reveal_info"] = {
        "accused": accused, "caller": caller, "cards": cards, "had_liar": had_liar,
        "loser": loser, "result": result, "eliminated": eliminated,
    }
    game["next_round_starter"] = loser
    game["phase"] = "round_end"
    game["reveal_until"] = time.time() + LIARS_REVEAL_SECONDS

def _liars_advance(game):
    now = time.time()
    if game["phase"] == "playing" and game["turn_deadline"] and now >= game["turn_deadline"]:
        _liars_timeout(game)
    elif game["phase"] == "round_end" and game["reveal_until"] and now >= game["reveal_until"]:
        if not _liars_eliminate_check(game):
            # if the loser got eliminated, hand the round to the next active player
            if game["next_round_starter"] in game["eliminated"]:
                order = game["players"]
                idx = order.index(game["next_round_starter"])
                for step in range(1, len(order) + 1):
                    cand = order[(idx + step) % len(order)]
                    if cand not in game["eliminated"]:
                        game["next_round_starter"] = cand
                        break
            game["phase"] = "playing"
            _start_liars_round(game)

def _liars_timeout(game):
    """A turn ran out of time: auto-call LIAR only when the rules actually
    force it (no cards left to play, or the lone-holder rule) — otherwise
    play a random legal card. No coin flips: the outcome should be
    predictable from the game state, not from a dice roll on top of it."""
    order = game["turn_order"]
    player = order[game["turn_idx"]]
    must_call = game["last_play"] is not None and (not game["hands"].get(player) or _liars_only_one_with_cards(game))
    if must_call:
        _liars_log(game, f"{player} ran out of time and had to call LIAR.")
        _liars_resolve_call(game, player)
        return
    hand = game["hands"].get(player) or []
    if not hand:
        # shouldn't normally happen (forced liar covers it), but stay safe
        nxt = _liars_next_idx(game, game["turn_idx"])
        if nxt is None:
            _liars_eliminate_check(game)
        else:
            game["turn_idx"] = nxt
            game["turn_deadline"] = _liars_deadline(game, order[nxt])
        return
    n = random.randint(1, min(3, len(hand)))
    played = [hand.pop(0) for _ in range(n)]
    _liars_commit_play(game, player, played, timed_out=True)

def _liars_commit_play(game, player, cards, timed_out=False):
    game["last_play"] = {"player": player, "cards": cards}
    game["pile_count"] += len(cards)
    suffix = " (timed out)" if timed_out else ""
    _liars_log(game, f"{player} played {len(cards)} card{'s' if len(cards) != 1 else ''} face down{suffix}.")
    nxt = _liars_next_idx(game, game["turn_idx"])
    if nxt is None:
        # nobody left who can act (shouldn't really happen given the
        # "must call liar" rule, but resolve gracefully)
        _liars_eliminate_check(game)
        return
    game["turn_idx"] = nxt
    game["turn_deadline"] = _liars_deadline(game, game["turn_order"][nxt])

class LiarsJoin(BaseModel):
    player: str = Field(min_length=1, max_length=24)

class LiarsPlay(BaseModel):
    player: str = Field(min_length=1, max_length=24)
    indices: List[int]

class LiarsCall(BaseModel):
    player: str = Field(min_length=1, max_length=24)

@app.get("/liars/state")
def liars_state(player: Optional[str] = Query(None)):
    game = LIARS
    with LIARS_LOCK:
        if player:
            p = player.strip()
            PRESENCE[p] = time.time()
            game["away"].discard(p)
        _liars_advance(game)

        order = game["turn_order"]
        current = order[game["turn_idx"]] if order and game["phase"] == "playing" else None
        p = player.strip() if player else None

        players_view = [{
            "name": name,
            "eliminated": name in game["eliminated"],
            "away": name in game["away"],
            "cards_left": len(game["hands"].get(name, [])),
            "chambers_left": len(game["revolvers"].get(name, [])) or 6,
            "is_turn": name == current,
        } for name in game["players"]]

        can_call = bool(current == p and game["phase"] == "playing" and game["last_play"] is not None)
        must_call = bool(current == p and game["phase"] == "playing" and _liars_only_one_with_cards(game) and game["last_play"] is not None)

        return {
            "phase": game["phase"],
            "round_num": game["round_num"],
            "table_type": game["table_type"],
            "table_type_name": CARD_NAME.get(game["table_type"]),
            "players": players_view,
            "your_hand": game["hands"].get(p, []) if p else [],
            "current_turn": current,
            "is_your_turn": current == p and game["phase"] == "playing",
            "can_call_liar": can_call,
            "must_call_liar": must_call,
            "last_play_count": len(game["last_play"]["cards"]) if game["last_play"] else 0,
            "last_play_player": game["last_play"]["player"] if game["last_play"] else None,
            "turn_deadline": game["turn_deadline"],
            "reveal_until": game["reveal_until"],
            "reveal_info": game["reveal_info"],
            "log": game["log"][-25:],
            "winner": game["winner"],
            "min_players": LIARS_MIN_PLAYERS,
            "max_players": LIARS_MAX_PLAYERS,
        }

@app.post("/liars/join")
def liars_join(payload: LiarsJoin):
    game = LIARS
    with LIARS_LOCK:
        p = payload.player.strip()
        PRESENCE[p] = time.time()
        if game["phase"] != "waiting":
            if p in game["players"]:
                game["away"].discard(p)
                return {"status": "ok"}
            raise HTTPException(400, "A round is already underway — wait for the next game.")
        if p not in game["players"]:
            if len(game["players"]) >= LIARS_MAX_PLAYERS:
                raise HTTPException(400, "Table is full (max 4 players).")
            game["players"].append(p)
            _liars_log(game, f"{p} sat down at the table.")
        return {"status": "ok"}

@app.post("/liars/leave")
def liars_leave(player: str = Body(..., embed=True)):
    game = LIARS
    with LIARS_LOCK:
        p = player.strip()
        if game["phase"] == "waiting":
            if p in game["players"]:
                game["players"].remove(p)
                _liars_log(game, f"{p} left the table.")
        else:
            # Mid-game: keep their seat/hand so they can rejoin the same
            # round, but they're "away" so timeouts play/call for them
            # instead of stalling everyone else.
            game["away"].add(p)
            _liars_log(game, f"{p} stepped away from the table.")
        return {"status": "ok"}

@app.post("/liars/start")
def liars_start(player: str = Body(..., embed=True)):
    game = LIARS
    with LIARS_LOCK:
        if game["phase"] != "waiting":
            raise HTTPException(400, "Game already started.")
        if player.strip() not in game["players"]:
            raise HTTPException(400, "Join the table first.")
        if not (LIARS_MIN_PLAYERS <= len(game["players"]) <= LIARS_MAX_PLAYERS):
            raise HTTPException(400, f"Need {LIARS_MIN_PLAYERS}-{LIARS_MAX_PLAYERS} players to start.")
        game["revolvers"] = {p: _new_revolver() for p in game["players"]}
        game["eliminated"] = set()
        game["next_round_starter"] = game["players"][0]
        game["phase"] = "playing"
        _start_liars_round(game)
        return {"status": "ok"}

@app.post("/liars/play")
def liars_play(payload: LiarsPlay):
    game = LIARS
    with LIARS_LOCK:
        p = payload.player.strip()
        if game["phase"] != "playing": raise HTTPException(400, "No round in progress.")
        order = game["turn_order"]
        if not order or order[game["turn_idx"]] != p: raise HTTPException(400, "It's not your turn.")
        if _liars_only_one_with_cards(game) and game["last_play"] is not None:
            raise HTTPException(400, "You're the only one with cards left — you must call LIAR.")
        idx = sorted(set(payload.indices))
        hand = game["hands"].get(p, [])
        if not (1 <= len(idx) <= 3): raise HTTPException(400, "Play 1 to 3 cards.")
        if any(i < 0 or i >= len(hand) for i in idx): raise HTTPException(400, "Invalid card selection.")
        cards = [hand[i] for i in idx]
        for i in reversed(idx):
            hand.pop(i)
        PRESENCE[p] = time.time()
        _liars_commit_play(game, p, cards)
        return {"status": "ok"}

@app.post("/liars/call_liar")
def liars_call_liar(payload: LiarsCall):
    game = LIARS
    with LIARS_LOCK:
        p = payload.player.strip()
        if game["phase"] != "playing": raise HTTPException(400, "No round in progress.")
        order = game["turn_order"]
        if not order or order[game["turn_idx"]] != p: raise HTTPException(400, "It's not your turn.")
        if game["last_play"] is None: raise HTTPException(400, "Nobody has played yet this round.")
        PRESENCE[p] = time.time()
        _liars_resolve_call(game, p)
        return {"status": "ok"}

@app.post("/liars/reset")
def liars_reset():
    global LIARS
    with LIARS_LOCK:
        LIARS = _fresh_liars()
    return {"status": "ok"}

# ==================== Sink the Battleship ====================
# Classic 2-player Battleship: 10x10 grid, standard 5-ship fleet, place in
# secret then take turns firing. No bonus turn on a hit — turns simply
# alternate, which keeps the pacing predictable and easy to follow.

BATTLESHIP_LOCK = threading.Lock()
BOARD_SIZE = 10
FLEET = [("Carrier", 5), ("Battleship", 4), ("Cruiser", 3), ("Submarine", 3), ("Destroyer", 2)]
FLEET_SIZE_BY_NAME = {n: s for n, s in FLEET}
BS_TURN_SECONDS = 45
BS_AWAY_GRACE_SECONDS = 4

def _fresh_battleship():
    return {
        "phase": "waiting",          # waiting -> placement -> battle -> game_over
        "players": [],               # exactly 2 once battle starts
        "boards": {},                # player -> 10x10 grid: None | "ship" | "hit" | "miss"
        "ships": {},                 # player -> [{"name":..., "cells":[[r,c],...]}]
        "ready": set(),
        "away": set(),
        "turn": None,
        "turn_deadline": None,
        "winner": None,
        "log": [],
        "last_shot": None,           # {"by":..., "row":.., "col":.., "hit":.., "sunk": name|None}
    }

BATTLESHIP = _fresh_battleship()

def _bs_log(game, text):
    game["log"].append({"t": time.time(), "text": text})
    game["log"] = game["log"][-40:]

def _bs_empty_board():
    return [[None for _ in range(BOARD_SIZE)] for _ in range(BOARD_SIZE)]

def _bs_opponent(game, player):
    others = [p for p in game["players"] if p != player]
    return others[0] if others else None

def _bs_deadline(game, player):
    seconds = BS_AWAY_GRACE_SECONDS if player in game["away"] else BS_TURN_SECONDS
    return time.time() + seconds

def _bs_validate_fleet(cells_by_ship):
    if sorted(cells_by_ship.keys()) != sorted(FLEET_SIZE_BY_NAME.keys()):
        raise HTTPException(400, "Fleet must include exactly one of each ship.")
    occupied = set()
    for ship_name, cells in cells_by_ship.items():
        expected = FLEET_SIZE_BY_NAME[ship_name]
        if len(cells) != expected:
            raise HTTPException(400, f"{ship_name} must be {expected} cells long.")
        rows = sorted(set(r for r, c in cells))
        cols = sorted(set(c for r, c in cells))
        for r, c in cells:
            if not (0 <= r < BOARD_SIZE and 0 <= c < BOARD_SIZE):
                raise HTTPException(400, f"{ship_name} is out of bounds.")
        if len(rows) == 1:
            c_sorted = sorted(c for _, c in cells)
            if c_sorted != list(range(c_sorted[0], c_sorted[0] + expected)):
                raise HTTPException(400, f"{ship_name} must be placed in a straight, unbroken line.")
        elif len(cols) == 1:
            r_sorted = sorted(r for r, _ in cells)
            if r_sorted != list(range(r_sorted[0], r_sorted[0] + expected)):
                raise HTTPException(400, f"{ship_name} must be placed in a straight, unbroken line.")
        else:
            raise HTTPException(400, f"{ship_name} must be placed in a straight line (no diagonals).")
        for cell in cells:
            key = tuple(cell)
            if key in occupied:
                raise HTTPException(400, "Ships can't overlap.")
            occupied.add(key)

def _bs_random_fleet():
    board_cells = [(r, c) for r in range(BOARD_SIZE) for c in range(BOARD_SIZE)]
    for _ in range(400):
        occupied = set()
        placed = {}
        ok = True
        for name, size in FLEET:
            for _try in range(200):
                horizontal = random.random() < 0.5
                if horizontal:
                    r = random.randint(0, BOARD_SIZE - 1)
                    c = random.randint(0, BOARD_SIZE - size)
                    cells = [(r, c + i) for i in range(size)]
                else:
                    r = random.randint(0, BOARD_SIZE - size)
                    c = random.randint(0, BOARD_SIZE - 1)
                    cells = [(r + i, c) for i in range(size)]
                if not any(cell in occupied for cell in cells):
                    occupied.update(cells)
                    placed[name] = [list(cell) for cell in cells]
                    break
            else:
                ok = False
                break
        if ok:
            return placed
    raise HTTPException(500, "Couldn't generate a random fleet, try again.")

def _bs_apply_fleet(game, player, cells_by_ship):
    board = _bs_empty_board()
    ships = []
    for name, cells in cells_by_ship.items():
        for r, c in cells:
            board[r][c] = "ship"
        ships.append({"name": name, "cells": [list(cell) for cell in cells]})
    game["boards"][player] = board
    game["ships"][player] = ships

def _bs_ship_sunk(game, player, ship):
    board = game["boards"][player]
    return all(board[r][c] == "hit" for r, c in ship["cells"])

def _bs_all_sunk(game, player):
    board = game["boards"][player]
    return all(board[r][c] != "ship" for r in range(BOARD_SIZE) for c in range(BOARD_SIZE))

def _bs_resolve_shot(game, attacker, defender, row, col):
    board = game["boards"][defender]
    cell = board[row][col]
    if cell in ("hit", "miss"):
        raise HTTPException(400, "Already fired at that cell.")
    hit = cell == "ship"
    board[row][col] = "hit" if hit else "miss"
    sunk_name = None
    if hit:
        for ship in game["ships"][defender]:
            if [row, col] in ship["cells"] and _bs_ship_sunk(game, defender, ship):
                sunk_name = ship["name"]
                break
    game["last_shot"] = {"by": attacker, "row": row, "col": col, "hit": hit, "sunk": sunk_name}
    if sunk_name:
        _bs_log(game, f"{attacker} fired on {defender} — HIT, and sank the {sunk_name}!")
    elif hit:
        _bs_log(game, f"{attacker} fired on {defender} — hit!")
    else:
        _bs_log(game, f"{attacker} fired on {defender} — miss.")

    if _bs_all_sunk(game, defender):
        game["phase"] = "game_over"
        game["winner"] = attacker
        game["turn"] = None
        game["turn_deadline"] = None
        _bs_log(game, f"{defender}'s fleet is destroyed — {attacker} wins!")
    else:
        game["turn"] = defender
        game["turn_deadline"] = _bs_deadline(game, defender)

def _bs_advance(game):
    if game["phase"] != "battle": return
    now = time.time()
    if game["turn_deadline"] and now >= game["turn_deadline"]:
        attacker = game["turn"]
        defender = _bs_opponent(game, attacker)
        if not defender: return
        board = game["boards"][defender]
        open_cells = [(r, c) for r in range(BOARD_SIZE) for c in range(BOARD_SIZE) if board[r][c] not in ("hit", "miss")]
        if not open_cells: return
        r, c = random.choice(open_cells)
        _bs_log(game, f"{attacker} ran out of time — firing blind.")
        _bs_resolve_shot(game, attacker, defender, r, c)

class BattleshipJoin(BaseModel):
    player: str = Field(min_length=1, max_length=24)

class BattleshipShipPlacement(BaseModel):
    name: str
    cells: List[List[int]]

class BattleshipPlace(BaseModel):
    player: str = Field(min_length=1, max_length=24)
    ships: List[BattleshipShipPlacement]

class BattleshipFire(BaseModel):
    player: str = Field(min_length=1, max_length=24)
    row: int
    col: int

def _bs_masked_board(board):
    """What an opponent is allowed to see: hits/misses only, ships hidden."""
    return [[cell if cell in ("hit", "miss") else None for cell in row] for row in board]

@app.get("/battleship/state")
def battleship_state(player: Optional[str] = Query(None)):
    game = BATTLESHIP
    with BATTLESHIP_LOCK:
        if player:
            p = player.strip()
            PRESENCE[p] = time.time()
            game["away"].discard(p)
        _bs_advance(game)

        p = player.strip() if player else None
        opponent = _bs_opponent(game, p) if p else None

        return {
            "phase": game["phase"],
            "players": game["players"],
            "ready": sorted(game["ready"]),
            "away": sorted(game["away"]),
            "your_board": game["boards"].get(p),
            "your_ships": game["ships"].get(p, []),
            "opponent": opponent,
            "opponent_board": _bs_masked_board(game["boards"][opponent]) if opponent and opponent in game["boards"] else None,
            "is_your_turn": bool(p) and game["turn"] == p,
            "turn": game["turn"],
            "turn_deadline": game["turn_deadline"],
            "winner": game["winner"],
            "last_shot": game["last_shot"],
            "log": game["log"][-25:],
            "fleet": [{"name": n, "size": s} for n, s in FLEET],
            "board_size": BOARD_SIZE,
        }

@app.post("/battleship/join")
def battleship_join(payload: BattleshipJoin):
    game = BATTLESHIP
    with BATTLESHIP_LOCK:
        p = payload.player.strip()
        PRESENCE[p] = time.time()
        if game["phase"] != "waiting":
            if p in game["players"]:
                game["away"].discard(p)
                return {"status": "ok"}
            raise HTTPException(400, "A match is already underway — wait for the next game.")
        if p not in game["players"]:
            if len(game["players"]) >= 2:
                raise HTTPException(400, "This game is full (2 players).")
            game["players"].append(p)
            _bs_log(game, f"{p} joined the battle.")
            if len(game["players"]) == 2:
                game["phase"] = "placement"
                _bs_log(game, "Both captains aboard — place your fleets.")
        return {"status": "ok"}

@app.post("/battleship/leave")
def battleship_leave(player: str = Body(..., embed=True)):
    game = BATTLESHIP
    with BATTLESHIP_LOCK:
        p = player.strip()
        if game["phase"] == "waiting":
            if p in game["players"]:
                game["players"].remove(p)
                _bs_log(game, f"{p} left.")
        else:
            game["away"].add(p)
            _bs_log(game, f"{p} stepped away.")
        return {"status": "ok"}

def _bs_try_start_battle(game):
    if game["phase"] == "placement" and len(game["players"]) == 2 and all(p in game["ready"] for p in game["players"]):
        game["phase"] = "battle"
        game["turn"] = game["players"][0]
        game["turn_deadline"] = _bs_deadline(game, game["turn"])
        _bs_log(game, f"Fleets locked in — {game['turn']} fires first.")

@app.post("/battleship/place")
def battleship_place(payload: BattleshipPlace):
    game = BATTLESHIP
    with BATTLESHIP_LOCK:
        p = payload.player.strip()
        if game["phase"] != "placement" or p not in game["players"]:
            raise HTTPException(400, "Not in the placement phase for this player.")
        cells_by_ship = {s.name: [tuple(c) for c in s.cells] for s in payload.ships}
        _bs_validate_fleet(cells_by_ship)
        _bs_apply_fleet(game, p, cells_by_ship)
        game["ready"].add(p)
        _bs_log(game, f"{p} locked in their fleet.")
        _bs_try_start_battle(game)
        return {"status": "ok"}

@app.post("/battleship/randomize")
def battleship_randomize(player: str = Body(..., embed=True)):
    game = BATTLESHIP
    with BATTLESHIP_LOCK:
        p = player.strip()
        if game["phase"] != "placement" or p not in game["players"]:
            raise HTTPException(400, "Not in the placement phase for this player.")
        fleet = _bs_random_fleet()
        _bs_apply_fleet(game, p, {n: [tuple(c) for c in cells] for n, cells in fleet.items()})
        game["ready"].add(p)
        _bs_log(game, f"{p} auto-deployed their fleet.")
        _bs_try_start_battle(game)
        return {"status": "ok", "ships": game["ships"][p]}

@app.post("/battleship/fire")
def battleship_fire(payload: BattleshipFire):
    game = BATTLESHIP
    with BATTLESHIP_LOCK:
        p = payload.player.strip()
        if game["phase"] != "battle": raise HTTPException(400, "No battle in progress.")
        if game["turn"] != p: raise HTTPException(400, "It's not your turn.")
        opponent = _bs_opponent(game, p)
        if not opponent: raise HTTPException(400, "No opponent.")
        if not (0 <= payload.row < BOARD_SIZE and 0 <= payload.col < BOARD_SIZE):
            raise HTTPException(400, "Shot is off the board.")
        PRESENCE[p] = time.time()
        _bs_resolve_shot(game, p, opponent, payload.row, payload.col)
        return {"status": "ok"}

@app.post("/battleship/reset")
def battleship_reset():
    global BATTLESHIP
    with BATTLESHIP_LOCK:
        BATTLESHIP = _fresh_battleship()
    return {"status": "ok"}

