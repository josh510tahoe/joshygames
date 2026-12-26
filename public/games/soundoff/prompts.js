export const PROMPT_PACKS = [
  {
    category: 'Animals',
    words: ['Angry Goose', 'Purring Cat', 'Snoring Dog', 'Rooster at Dawn', 'Bullfrog'],
  },
  {
    category: 'Kitchen Chaos',
    words: ['Microwave Beep', 'Sizzling Bacon', 'Blender on High', 'Popcorn Popping', 'Crunching Chips'],
  },
  {
    category: 'Vehicles & Machines',
    words: ['Chainsaw', 'Race Car Passing', 'Old Car Won’t Start', 'Helicopter', 'Subway Brakes'],
  },
  {
    category: 'Sci-Fi & Cartoon',
    words: ['Laser Blaster', 'Lightsaber Hum', 'Cartoon Slip', 'UFO Hovering', 'Robot Powering Down'],
  },
  {
    category: 'Everyday Sounds',
    words: ['Velcro Rip', 'Zipper', 'Squeaky Door', 'Knock on Wood', 'Bubble Wrap'],
  },
  {
    category: 'Nature & Weather',
    words: ['Thunderclap', 'Howling Wind', 'Crickets at Night', 'Ocean Wave', 'Crackling Campfire'],
  },
  {
    category: 'Party & Sports',
    words: ['Champagne Cork', 'Air Horn', 'Basketball Swish', 'Referee Whistle', 'Bowling Strike'],
  },
  {
    category: 'Wild Animals',
    words: ['T-Rex Roar', 'Elephant Trumpet', 'Monkey Chatter', 'Rattlesnake', 'Owl Hoot'],
  },
  {
    category: 'Spooky Night',
    words: ['Ghost Wail', 'Evil Laugh', 'Wolf Howl', 'Creaking Floor', 'Witch Cackle'],
  },
  {
    category: 'Music & Beatbox',
    words: ['Record Scratch', 'Drumroll', 'Trombone Fail', 'Guitar Solo', 'Bass Drop'],
  },
  {
    category: 'Morning Routine',
    words: ['Alarm Clock', 'Brushing Teeth', 'Yawning Loudly', 'Coffee Pouring', 'Toaster Pop'],
  },
  {
    category: 'Office & Tech',
    words: ['Dial-Up Modem', 'Keyboard Mash', 'Printer Jam', 'Phone Vibrating', 'Camera Shutter'],
  },
  {
    category: 'Barnyard',
    words: ['Mooing Cow', 'Oinking Pig', 'Galloping Horse', 'Baaing Sheep', 'Clucking Chicken'],
  },
  {
    category: 'Action Movie',
    words: ['Explosion', 'Kung Fu Whoosh', 'Siren Wail', 'Tire Screech', 'Sword Clash'],
  },
  {
    category: 'Water & Pool',
    words: ['Cannonball Splash', 'Blowing Bubbles', 'Dripping Faucet', 'Flushing Toilet', 'Slurping Straw'],
  },
  {
    category: 'Bugs & Tiny Things',
    words: ['Buzzing Mosquito', 'Bumblebee', 'Cicada Swarm', 'Fly Swat', 'Frog Catching Fly'],
  },
  {
    category: 'Human Reactions',
    words: ['Sneeze', 'Hiccup', 'Gasp', 'Chattering Teeth', 'Clearing Throat'],
  },
  {
    category: 'Arcade Classics',
    words: ['Coin Pickup', 'Jump Boing', 'Game Over', 'Power-Up Chime', 'Pinball Bumper'],
  },
];

export const AVATAR_COLORS = [
  '#E84A27',
  '#189664',
  '#2563EB',
  '#D97706',
  '#C026D3',
  '#0F766E',
  '#BE123C',
  '#4F46E5',
];

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateRoomCode() {
  let code = '';
  for (let i = 0; i < 4; i += 1) {
    code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return code;
}

export function pickAvatarColor(seedText = '') {
  let hash = 0;
  for (let i = 0; i < seedText.length; i += 1) {
    hash = (hash * 31 + seedText.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export function pickPromptPack(usedCategories = []) {
  const unused = PROMPT_PACKS.filter((p) => !usedCategories.includes(p.category));
  const pool = unused.length > 0 ? unused : PROMPT_PACKS;
  const pack = pool[Math.floor(Math.random() * pool.length)];
  const words = [...pack.words];
  const targetWord = words[Math.floor(Math.random() * words.length)];
  return {
    category: pack.category,
    words,
    targetWord,
  };
}
