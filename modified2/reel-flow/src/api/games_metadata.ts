import { Gamepad2, Brain, RotateCcw, Plane, Crosshair, Shield, Zap } from 'lucide-react-native';

export const ICON_MAP: Record<string, any> = {
  Gamepad2,
  Brain,
  RotateCcw,
  Plane,
  Crosshair,
  Shield,
  Zap
};

export type GameMetadata = {
  id: string;
  title: string;
  subtitle: string;
  path: string;
  thumbnail: string;
  accent: string;
  iconName: string;
  /** Screen orientation the game is designed for (default portrait). */
  orientation?: 'portrait' | 'landscape';
};

export const GAMES_METADATA: Record<string, GameMetadata> = {
  "hitball": {
    "id": "hitball",
    "title": "Pinball Precision",
    "subtitle": "Arcade",
    "path": "hitball",
    "thumbnail": "hitball/assets/ball.png",
    "accent": "#F2994A",
    "iconName": "Gamepad2"
  },
  "puzzle": {
    "id": "puzzle",
    "title": "Picture Puzzle",
    "subtitle": "Brain",
    "path": "puzzle",
    "thumbnail": "puzzle/assets/img/jinduBg.png",
    "accent": "#FF4D1A",
    "iconName": "Brain"
  },
  "minorminer": {
    "id": "minorminer",
    "title": "Little Gold Miner",
    "subtitle": "Arcade",
    "path": "minorminer",
    "thumbnail": "minorminer/assets/img/player-speedo-warp.png",
    "accent": "#FFD700",
    "iconName": "Gamepad2",
    "orientation": "landscape"
  },
  "breakout3": {
    "id": "breakout3",
    "title": "Brick Breaker",
    "subtitle": "Arcade",
    "path": "breakout3",
    "thumbnail": "breakout3/assets/breakout.png",
    "accent": "#27E1C1",
    "iconName": "Gamepad2",
    "orientation": "landscape"
  },
  "run": {
    "id": "run",
    "title": "Dodge Run",
    "subtitle": "Casual",
    "path": "run",
    "thumbnail": "run/assets/run_bg.jpg",
    "accent": "#B983FF",
    "iconName": "Gamepad2"
  },
  "fruit": {
    "id": "fruit",
    "title": "Fruit Slice",
    "subtitle": "Action",
    "path": "fruit",
    "thumbnail": "fruit/assets/logo.png",
    "accent": "#B983FF",
    "iconName": "Zap",
    "orientation": "landscape"
  },
  "charge": {
    "id": "charge",
    "title": "Keep Charging",
    "subtitle": "Casual",
    "path": "charge",
    "thumbnail": "charge/assets/images/title11.png",
    "accent": "#7CFFB2",
    "iconName": "Gamepad2"
  },
  "susliks": {
    "id": "susliks",
    "title": "Whack-a-Mole Battle",
    "subtitle": "Arcade",
    "path": "susliks",
    "thumbnail": "susliks/assets/bg.png",
    "accent": "#27E1C1",
    "iconName": "Gamepad2",
    "orientation": "landscape"
  },
  "petparty": {
    "id": "petparty",
    "title": "Pet Pop Party",
    "subtitle": "Casual",
    "path": "petparty",
    "thumbnail": "petparty/assets/images/game/fullscreen_icon.png",
    "accent": "#B983FF",
    "iconName": "Gamepad2"
  },
  "arpg": {
    "id": "arpg",
    "title": "Action RPG Quest",
    "subtitle": "RPG",
    "path": "arpg",
    "thumbnail": "arpg/images/logo.png",
    "accent": "#FFD700",
    "iconName": "Shield"
  },
  "rocket": {
    "id": "rocket",
    "title": "Rocket Flight",
    "subtitle": "Simulation",
    "path": "rocket",
    "thumbnail": "rocket/assets/sitelogo-sheet0.png",
    "accent": "#6B8CFF",
    "iconName": "Brain"
  },
  "tank": {
    "id": "tank",
    "title": "Modern Tank Battle",
    "subtitle": "Action",
    "path": "tank",
    "thumbnail": "tank/assets/img/player1.png",
    "accent": "#B983FF",
    "iconName": "Zap",
    "orientation": "landscape"
  },
  "getcockscomb": {
    "id": "getcockscomb",
    "title": "Catch the Crests",
    "subtitle": "Casual",
    "path": "getcockscomb",
    "thumbnail": "getcockscomb/assets/images/title.png",
    "accent": "#27E1C1",
    "iconName": "Gamepad2"
  },
  "jokingyou": {
    "id": "jokingyou",
    "title": "Joking Around",
    "subtitle": "Casual",
    "path": "jokingyou",
    "thumbnail": "jokingyou/assets/sprites/player/PlayerMask.png",
    "accent": "#27E1C1",
    "iconName": "Gamepad2"
  },
  "allalive": {
    "id": "allalive",
    "title": "Nobody Dies",
    "subtitle": "Action",
    "path": "allalive",
    "thumbnail": "allalive/assets/background.jpg",
    "accent": "#56CCF2",
    "iconName": "Zap"
  },
  "fctank": {
    "id": "fctank",
    "title": "Tank Defense",
    "subtitle": "Action",
    "path": "fctank",
    "thumbnail": "fctank/assets/logo.jpg",
    "accent": "#56CCF2",
    "iconName": "Zap",
    "orientation": "landscape"
  },
  "40963": {
    "id": "40963",
    "title": "4096 Mania",
    "subtitle": "Puzzle",
    "path": "40963",
    "thumbnail": "40963/assets/sprites/logo.png",
    "accent": "#6B8CFF",
    "iconName": "Brain"
  },
  "nail": {
    "id": "nail",
    "title": "Avoid the Spikes",
    "subtitle": "Arcade",
    "path": "nail",
    "thumbnail": "nail/assets/bird.png",
    "accent": "#FFD700",
    "iconName": "Gamepad2"
  },
  "seckill": {
    "id": "seckill",
    "title": "Boss Rush",
    "subtitle": "Action",
    "path": "seckill",
    "thumbnail": "seckill/assets/backGround.png",
    "accent": "#7CFFB2",
    "iconName": "Zap"
  },
  "planewar": {
    "id": "planewar",
    "title": "Alien Plane Invasion",
    "subtitle": "Shooter",
    "path": "planewar",
    "thumbnail": "planewar/assets/player.png",
    "accent": "#6B8CFF",
    "iconName": "Crosshair"
  },
  "shoot": {
    "id": "shoot",
    "title": "Top-down Shooter",
    "subtitle": "Shooter",
    "path": "shoot",
    "thumbnail": "shoot/assets/bg.jpg",
    "accent": "#27E1C1",
    "iconName": "Crosshair",
    "orientation": "landscape"
  },
  "ballgame": {
    "id": "ballgame",
    "title": "Coin Hockey",
    "subtitle": "Sports",
    "path": "ballgame",
    "thumbnail": "ballgame/assets/yellow.png",
    "accent": "#FF4D1A",
    "iconName": "Gamepad2",
    "orientation": "landscape"
  },
  "knifehit3": {
    "id": "knifehit3",
    "title": "Knife Hit Master",
    "subtitle": "Arcade",
    "path": "knifehit3",
    "thumbnail": "knifehit3/assets/target.png",
    "accent": "#FFD700",
    "iconName": "Gamepad2"
  },
  "twowar": {
    "id": "twowar",
    "title": "Twin Fighters",
    "subtitle": "Action",
    "path": "twowar",
    "thumbnail": "twowar/images/background.jpg",
    "accent": "#B983FF",
    "iconName": "Zap"
  },
  "jump": {
    "id": "jump",
    "title": "Sky Jumper",
    "subtitle": "Arcade",
    "path": "jump",
    "thumbnail": "jump/images/bg.jpg",
    "accent": "#B983FF",
    "iconName": "Gamepad2"
  },
  "eatball": {
    "id": "eatball",
    "title": "Ball Eater",
    "subtitle": "Casual",
    "path": "eatball",
    "thumbnail": "eatball/assets/logo.png",
    "accent": "#6B8CFF",
    "iconName": "Gamepad2"
  },
  "collectstar": {
    "id": "collectstar",
    "title": "Catch Stars",
    "subtitle": "Casual",
    "path": "collectstar",
    "thumbnail": "collectstar/assets/dude.png",
    "accent": "#56CCF2",
    "iconName": "Gamepad2",
    "orientation": "landscape"
  },
  "rpgdemo": {
    "id": "rpgdemo",
    "title": "Retro RPG Quest",
    "subtitle": "RPG",
    "path": "rpgdemo",
    "thumbnail": "rpgdemo/assets/button-menu.png",
    "accent": "#56CCF2",
    "iconName": "Shield"
  },
  "fifty": {
    "id": "fifty",
    "title": "Survive 50 Seconds",
    "subtitle": "Survival",
    "path": "fifty",
    "thumbnail": "fifty/assets/logo.png",
    "accent": "#7CFFB2",
    "iconName": "Zap"
  },
  "timberpig": {
    "id": "timberpig",
    "title": "Woodcutter Pig",
    "subtitle": "Casual",
    "path": "timberpig",
    "thumbnail": "timberpig/assets/title.png",
    "accent": "#B983FF",
    "iconName": "Gamepad2"
  },
  "simplechess": {
    "id": "simplechess",
    "title": "Alien Attack",
    "subtitle": "Brain",
    "path": "simplechess",
    "thumbnail": "simplechess/assets/images/logo.png",
    "accent": "#27E1C1",
    "iconName": "Brain",
    "orientation": "landscape"
  },
  "attackonball": {
    "id": "attackonball",
    "title": "Attack On Ball",
    "subtitle": "Arcade",
    "path": "attackonball",
    "thumbnail": "attackonball/assets/Title.png",
    "accent": "#B983FF",
    "iconName": "Gamepad2"
  },
  "dragandmatch": {
    "id": "dragandmatch",
    "title": "Drag & Match",
    "subtitle": "Puzzle",
    "path": "dragandmatch",
    "thumbnail": "dragandmatch/assets/tiles.png",
    "accent": "#7CFFB2",
    "iconName": "Brain"
  },
  "kite": {
    "id": "kite",
    "title": "Fly the Kite",
    "subtitle": "Casual",
    "path": "kite",
    "thumbnail": "kite/assets/mainMenuBg.jpg",
    "accent": "#56CCF2",
    "iconName": "Gamepad2"
  },
  "bottle3": {
    "id": "bottle3",
    "title": "Falling Bottles",
    "subtitle": "Arcade",
    "path": "bottle3",
    "thumbnail": "bottle3/assets/logo_main-sheet0.png",
    "accent": "#7CFFB2",
    "iconName": "Gamepad2"
  },
  "tacit": {
    "id": "tacit",
    "title": "Tacit",
    "subtitle": "Brain",
    "path": "tacit",
    "thumbnail": "tacit/assets/icons/missonicon_green_1.png",
    "accent": "#FFD700",
    "iconName": "Brain",
    "orientation": "landscape"
  },
  "starship": {
    "id": "starship",
    "title": "Interstellar Starship",
    "subtitle": "Simulation",
    "path": "starship",
    "thumbnail": "starship/assets/player.png",
    "accent": "#FF4D1A",
    "iconName": "Brain",
    "orientation": "landscape"
  },
  "shenjingmao": {
    "id": "shenjingmao",
    "title": "Trap the Cat",
    "subtitle": "Puzzle",
    "path": "shenjingmao",
    "thumbnail": "shenjingmao/assets/images/bg.jpg",
    "accent": "#FF4D1A",
    "iconName": "Brain"
  },
  "fruitwar": {
    "id": "fruitwar",
    "title": "Fruit War",
    "subtitle": "Action",
    "path": "fruitwar",
    "thumbnail": "fruitwar/images/bg_orange.png",
    "accent": "#27E1C1",
    "iconName": "Zap"
  },
  "p2ball": {
    "id": "p2ball",
    "title": "Ball Blast",
    "subtitle": "Arcade",
    "path": "p2ball",
    "thumbnail": "p2ball/img/balls2.png",
    "accent": "#FF4D1A",
    "iconName": "Gamepad2"
  },
  "skeletonguard": {
    "id": "skeletonguard",
    "title": "Skeleton Tower Defense",
    "subtitle": "Strategy",
    "path": "skeletonguard",
    "thumbnail": "skeletonguard/assets/backgrounds/tower.png",
    "accent": "#7CFFB2",
    "iconName": "Gamepad2",
    "orientation": "landscape"
  },
  "magicplain": {
    "id": "magicplain",
    "title": "Bomb Plains",
    "subtitle": "Action",
    "path": "magicplain",
    "thumbnail": "magicplain/assets/tileset.png",
    "accent": "#B983FF",
    "iconName": "Zap",
    "orientation": "landscape"
  },
  "getthestarforyou": {
    "id": "getthestarforyou",
    "title": "Pluck Stars for You",
    "subtitle": "Casual",
    "path": "getthestarforyou",
    "thumbnail": "getthestarforyou/assets/images/menu.png",
    "accent": "#56CCF2",
    "iconName": "Gamepad2"
  },
  "eliminate": {
    "id": "eliminate",
    "title": "Hero Drop",
    "subtitle": "Puzzle",
    "path": "eliminate",
    "thumbnail": "eliminate/assets/sprites/tiles.png",
    "accent": "#FF4D1A",
    "iconName": "Brain"
  },
  "plane": {
    "id": "plane",
    "title": "Retro Jet Fighter",
    "subtitle": "Shooter",
    "path": "plane",
    "thumbnail": "plane/assets/logo.jpg",
    "accent": "#F2994A",
    "iconName": "Crosshair"
  },
  "mota": {
    "id": "mota",
    "title": "Magic Tower Ascent",
    "subtitle": "RPG",
    "path": "mota",
    "thumbnail": "mota/assets/player.png",
    "accent": "#FF4D1A",
    "iconName": "Shield"
  },
  "dinosaur": {
    "id": "dinosaur",
    "title": "Dino Fruit Hunt",
    "subtitle": "Arcade",
    "path": "dinosaur",
    "thumbnail": "dinosaur/assets/images/BG.png",
    "accent": "#27E1C1",
    "iconName": "Gamepad2"
  },
  "downfloor": {
    "id": "downfloor",
    "title": "Going Downstairs",
    "subtitle": "Arcade",
    "path": "downfloor",
    "thumbnail": "downfloor/assets/hero.png",
    "accent": "#56CCF2",
    "iconName": "Gamepad2"
  },
  "quitsmoke": {
    "id": "quitsmoke",
    "title": "Smoke Stopper",
    "subtitle": "Casual",
    "path": "quitsmoke",
    "thumbnail": "quitsmoke/assets/images/preloadbar.png",
    "accent": "#27E1C1",
    "iconName": "Gamepad2"
  },
  "getogether": {
    "id": "getogether",
    "title": "Get Together",
    "subtitle": "Casual",
    "path": "getogether",
    "thumbnail": "getogether/assets/background.png",
    "accent": "#6B8CFF",
    "iconName": "Gamepad2"
  },
  "memory": {
    "id": "memory",
    "title": "Card Memory Match",
    "subtitle": "Brain",
    "path": "memory",
    "thumbnail": "memory/assets/background2.png",
    "accent": "#56CCF2",
    "iconName": "Brain"
  },
  "maze": {
    "id": "maze",
    "title": "Labyrinth Escape",
    "subtitle": "Puzzle",
    "path": "maze",
    "thumbnail": "maze/assets/player.png",
    "accent": "#56CCF2",
    "iconName": "Brain"
  },
  "circlepath": {
    "id": "circlepath",
    "title": "Climb Higher",
    "subtitle": "Casual",
    "path": "circlepath",
    "thumbnail": "circlepath/assets/ball.png",
    "accent": "#F2994A",
    "iconName": "Gamepad2"
  },
  "flappybird": {
    "id": "flappybird",
    "title": "Tap Bird",
    "subtitle": "Arcade",
    "path": "flappybird",
    "thumbnail": "flappybird/assets/title.png",
    "accent": "#FF4D1A",
    "iconName": "Gamepad2"
  },
  "rhythm": {
    "id": "rhythm",
    "title": "Rhythm Tap",
    "subtitle": "Music",
    "path": "rhythm",
    "thumbnail": "rhythm/image/beijing0006.png",
    "accent": "#7CFFB2",
    "iconName": "Gamepad2"
  },
  "donottapwhitetile": {
    "id": "donottapwhitetile",
    "title": "Dark Tiles",
    "subtitle": "Arcade",
    "path": "donottapwhitetile",
    "thumbnail": "donottapwhitetile/assets/background.png",
    "accent": "#FFD700",
    "iconName": "Gamepad2"
  },
  "breaklovers": {
    "id": "breaklovers",
    "title": "Lovers Splitter",
    "subtitle": "Casual",
    "path": "breaklovers",
    "thumbnail": "breaklovers/assets/img/bg.png",
    "accent": "#B983FF",
    "iconName": "Gamepad2"
  },
  "candy": {
    "id": "candy",
    "title": "Feed the Candy Monster",
    "subtitle": "Casual",
    "path": "candy",
    "thumbnail": "candy/img/monster-cover.png",
    "accent": "#6B8CFF",
    "iconName": "Gamepad2"
  },
  "getcoins3": {
    "id": "getcoins3",
    "title": "Gold Coins Collector",
    "subtitle": "Casual",
    "path": "getcoins3",
    "thumbnail": "getcoins3/assets/images/gold_bar.png",
    "accent": "#FF4D1A",
    "iconName": "Gamepad2"
  },
  "jumpone": {
    "id": "jumpone",
    "title": "Jump and Hop",
    "subtitle": "Casual",
    "path": "jumpone",
    "thumbnail": "jumpone/assets/icons.png",
    "accent": "#27E1C1",
    "iconName": "Gamepad2"
  },
  "2048": {
    "id": "2048",
    "title": "2048",
    "subtitle": "Puzzle",
    "path": "2048",
    "thumbnail": "2048/assets/logo.png",
    "accent": "#F2994A",
    "iconName": "Brain"
  },
  "scaldfish": {
    "id": "scaldfish",
    "title": "Lantern Stack",
    "subtitle": "Casual",
    "path": "scaldfish",
    "thumbnail": "scaldfish/assets/icon.jpg",
    "accent": "#7CFFB2",
    "iconName": "Gamepad2"
  },
  "runrobot": {
    "id": "runrobot",
    "title": "Run Robot Run",
    "subtitle": "Runner",
    "path": "runrobot",
    "thumbnail": "runrobot/assets/apple-touch-icon.png",
    "accent": "#7CFFB2",
    "iconName": "Zap",
    "orientation": "landscape"
  },
  "quickrush3": {
    "id": "quickrush3",
    "title": "Quick Rush Runner",
    "subtitle": "Runner",
    "path": "quickrush3",
    "thumbnail": "quickrush3/assets/images/rush-menu-scene.png",
    "accent": "#FF4D1A",
    "iconName": "Zap"
  },
  "legendofwolf": {
    "id": "legendofwolf",
    "title": "Legend of the Wolf",
    "subtitle": "Adventure",
    "path": "legendofwolf",
    "thumbnail": "legendofwolf/assets/images/menu-sprites2.png",
    "accent": "#FF4D1A",
    "iconName": "Shield",
    "orientation": "landscape"
  }
};
