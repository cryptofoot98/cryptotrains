import type { Rarity, Terrain, TrainGenes } from '@cryptotrains/core';

export const RARITY_COLOR: Record<Rarity, string> = {
  Common: '#8a8f98',
  Uncommon: '#3a9d5d',
  Rare: '#2e86de',
  Epic: '#8e44ad',
  Legendary: '#e67e22',
  Mythic: '#e84393',
};

function livery(seed: number) {
  const hue = seed % 360;
  const sat = 45 + ((seed >> 9) % 30);
  return {
    body: `hsl(${hue} ${sat}% 42%)`,
    dark: `hsl(${hue} ${sat}% 26%)`,
    light: `hsl(${hue} ${sat}% 62%)`,
    stripe: `hsl(${(hue + 180) % 360} 70% 55%)`,
  };
}

function css(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

function wheel(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, spin: number, rim: string) {
  ctx.fillStyle = '#222';
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = rim; ctx.lineWidth = Math.max(1, r * 0.18);
  ctx.beginPath(); ctx.arc(x, y, r * 0.7, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + Math.cos(spin) * r * 0.7, y + Math.sin(spin) * r * 0.7);
  ctx.lineTo(x - Math.cos(spin) * r * 0.7, y - Math.sin(spin) * r * 0.7);
  ctx.stroke();
}

/**
 * Draw a locomotive facing right with its rear-left at (x, y) on the rail line.
 * Unit size is ~140 x 60 at scale 1.
 */
export function drawTrain(ctx: CanvasRenderingContext2D, g: TrainGenes, x: number, y: number, s = 1, spin = 0) {
  const c = livery(g.livery);
  const trim = RARITY_COLOR[g.rarity];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);

  switch (g.family) {
    case 'Steam': {
      ctx.fillStyle = c.dark; ctx.fillRect(0, -52, 38, 40); // cab
      ctx.fillStyle = c.light; ctx.fillRect(6, -46, 14, 12); // window
      ctx.fillStyle = c.body; ctx.fillRect(-4, -56, 46, 6); // roof
      ctx.fillStyle = c.body;
      ctx.beginPath(); ctx.roundRect(36, -40, 84, 28, 12); ctx.fill(); // boiler
      ctx.fillStyle = trim; ctx.fillRect(36, -28, 84, 4);
      ctx.fillStyle = '#2a2a2a'; ctx.fillRect(100, -60, 12, 22); // chimney
      ctx.fillRect(96, -62, 20, 5);
      ctx.fillStyle = c.dark; ctx.beginPath(); ctx.arc(72, -42, 7, Math.PI, 0); ctx.fill(); // dome
      ctx.fillStyle = '#333';
      ctx.beginPath(); ctx.moveTo(120, -12); ctx.lineTo(134, 0); ctx.lineTo(120, 0); ctx.fill(); // cowcatcher
      ctx.fillStyle = '#1b1b1b'; ctx.fillRect(-2, -14, 126, 6);
      wheel(ctx, 16, -8, 8, spin, trim);
      wheel(ctx, 48, -12, 12, spin, trim);
      wheel(ctx, 76, -12, 12, spin, trim);
      wheel(ctx, 106, -7, 7, spin, trim);
      break;
    }
    case 'Diesel': {
      ctx.fillStyle = c.body; ctx.fillRect(0, -44, 126, 30);
      ctx.fillStyle = c.dark; ctx.fillRect(86, -58, 40, 16); // cab
      ctx.fillStyle = c.light; ctx.fillRect(94, -55, 26, 9);
      ctx.fillStyle = trim; ctx.fillRect(0, -26, 126, 5);
      ctx.fillStyle = c.dark;
      for (let i = 0; i < 6; i++) ctx.fillRect(8 + i * 12, -40, 6, 10); // grilles
      ctx.fillStyle = '#1b1b1b'; ctx.fillRect(2, -14, 122, 5);
      for (const wx of [14, 34, 92, 112]) wheel(ctx, wx, -7, 7, spin, trim);
      break;
    }
    case 'Electric': {
      ctx.fillStyle = c.body; ctx.beginPath(); ctx.roundRect(0, -50, 130, 36, 6); ctx.fill();
      ctx.fillStyle = c.light;
      ctx.fillRect(112, -44, 12, 12); ctx.fillRect(6, -44, 12, 12);
      for (let i = 0; i < 4; i++) ctx.fillRect(30 + i * 20, -44, 12, 10);
      ctx.fillStyle = trim; ctx.fillRect(0, -26, 130, 4);
      ctx.strokeStyle = '#444'; ctx.lineWidth = 2; // pantograph
      ctx.beginPath(); ctx.moveTo(50, -50); ctx.lineTo(64, -66); ctx.lineTo(78, -50); ctx.moveTo(56, -66); ctx.lineTo(72, -66); ctx.stroke();
      ctx.fillStyle = '#1b1b1b'; ctx.fillRect(4, -14, 122, 5);
      for (const wx of [16, 36, 94, 114]) wheel(ctx, wx, -7, 7, spin, trim);
      break;
    }
    case 'Maglev': {
      ctx.fillStyle = c.body;
      ctx.beginPath();
      ctx.moveTo(0, -14); ctx.lineTo(0, -46); ctx.lineTo(90, -48);
      ctx.quadraticCurveTo(140, -44, 142, -14); ctx.closePath(); ctx.fill();
      ctx.fillStyle = c.light;
      ctx.beginPath(); ctx.moveTo(104, -44); ctx.quadraticCurveTo(128, -40, 132, -28); ctx.lineTo(108, -30); ctx.fill();
      for (let i = 0; i < 4; i++) ctx.fillRect(10 + i * 22, -40, 14, 8);
      ctx.fillStyle = trim; ctx.fillRect(0, -22, 138, 4);
      ctx.fillStyle = c.stripe; ctx.globalAlpha = 0.6 + 0.4 * Math.abs(Math.sin(spin));
      ctx.fillRect(4, -10, 130, 3); ctx.globalAlpha = 1;
      break;
    }
  }
  ctx.restore();
}

export function drawScene(ctx: CanvasRenderingContext2D, terrain: Terrain, w: number, h: number, offset = 0) {
  const sky = css('--sky');
  const ground = css('--ground');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
  const horizon = h * 0.62;
  ctx.save();
  switch (terrain) {
    case 'Mountain':
      ctx.fillStyle = '#7d8aa0';
      for (let i = -1; i < 6; i++) {
        const bx = ((i * 180 - offset * 0.3) % (w + 360)) - 60;
        ctx.beginPath(); ctx.moveTo(bx, horizon); ctx.lineTo(bx + 90, horizon - 110); ctx.lineTo(bx + 180, horizon); ctx.fill();
        ctx.fillStyle = '#f1f1f1';
        ctx.beginPath(); ctx.moveTo(bx + 72, horizon - 82); ctx.lineTo(bx + 90, horizon - 110); ctx.lineTo(bx + 108, horizon - 82); ctx.fill();
        ctx.fillStyle = '#7d8aa0';
      }
      break;
    case 'Coastal':
      ctx.fillStyle = '#3d7ea6'; ctx.fillRect(0, horizon - 30, w, 30);
      ctx.strokeStyle = '#9fd0ec'; ctx.lineWidth = 2;
      for (let i = 0; i < 14; i++) {
        const wx = ((i * 70 - offset * 0.5) % (w + 70) + w + 70) % (w + 70) - 35;
        ctx.beginPath(); ctx.arc(wx, horizon - 14, 8, Math.PI, 0); ctx.stroke();
      }
      break;
    case 'Metro':
      for (let i = -1; i < 12; i++) {
        const bx = (((i * 80 - offset * 0.4) % (w + 160)) + w + 160) % (w + 160) - 80;
        const bh = 50 + ((i * 37) % 70);
        ctx.fillStyle = '#5b6470'; ctx.fillRect(bx, horizon - bh, 60, bh);
        ctx.fillStyle = '#f5d76e';
        for (let r = 0; r < bh / 14 - 1; r++) for (let col = 0; col < 3; col++) if ((r + col + i) % 3) ctx.fillRect(bx + 8 + col * 17, horizon - bh + 8 + r * 14, 8, 6);
      }
      break;
    case 'Plains':
      ctx.fillStyle = '#8fb36b';
      for (let i = -1; i < 6; i++) {
        const bx = (((i * 220 - offset * 0.3) % (w + 440)) + w + 440) % (w + 440) - 220;
        ctx.beginPath(); ctx.ellipse(bx + 110, horizon, 140, 40, 0, Math.PI, 0); ctx.fill();
      }
      break;
  }
  ctx.restore();
  ctx.fillStyle = ground; ctx.fillRect(0, horizon, w, h - horizon);
  // Track
  const ry = h * 0.82;
  ctx.fillStyle = '#6b4f35';
  for (let x = -((offset) % 24); x < w; x += 24) ctx.fillRect(x, ry - 2, 12, 8);
  ctx.fillStyle = '#9aa0a6'; ctx.fillRect(0, ry - 4, w, 3);
  return ry - 4;
}
