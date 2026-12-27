export interface MotionField {
  cols: number;
  rows: number;
  count: number;
  rest: Float32Array;
  offset: Float32Array;
  velocity: Float32Array;
  force: Float32Array;
  next: Float32Array;
  wave: Float32Array;
  energy: Float32Array;
  awake: boolean;
}

export interface MotionPointer {
  x: number;
  y: number;
  vx: number;
  vy: number;
  inside: boolean;
}

export interface MotionShock {
  x: number;
  y: number;
  start: number;
  // Custom arrival time per world point (seconds from start) for waves that are not radial fronts.
  delayAt?: (x: number, y: number) => number;
  band?: number;
  duration?: number;
}

export interface MotionSettings {
  cellSize: number;
  proximity: number;
  strength: number;
  bounce: number;
  tension: number;
  returnDuration: number;
  shockRadius: number;
  shockStrength: number;
}

const SHOCK_TRAVEL = 650;

const smootherstep = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
};

export const createMotionField = (cols: number, rows: number, rest: Float32Array): MotionField => {
  const count = cols * rows;
  return {
    cols,
    rows,
    count,
    rest,
    offset: new Float32Array(count * 2),
    velocity: new Float32Array(count * 2),
    force: new Float32Array(count * 2),
    next: new Float32Array(count * 2),
    wave: new Float32Array(count * 4),
    energy: new Float32Array(count),
    awake: false
  };
};

export const resetMotionField = (field: MotionField) => {
  field.offset.fill(0);
  field.velocity.fill(0);
  field.force.fill(0);
  field.next.fill(0);
  field.wave.fill(0);
  field.energy.fill(0);
  field.awake = false;
};

export const stepMotionField = (
  field: MotionField,
  dt: number,
  now: number,
  pointer: MotionPointer,
  shocks: MotionShock[],
  settings: MotionSettings
): boolean => {
  const speed = Math.hypot(pointer.vx, pointer.vy);
  const driving = pointer.inside && settings.strength > 0 && speed > 0.001;
  if (!field.awake && !driving && shocks.length === 0) {
    pointer.vx = 0;
    pointer.vy = 0;
    return false;
  }
  field.awake = true;
  const zeta = 1 - 0.85 * Math.min(1, Math.max(0, settings.bounce));
  const omega = 4 / (zeta * Math.max(0.2, settings.returnDuration));
  const stiffness = omega * omega;
  const damping = 2 * zeta * omega;
  const radius = Math.max(1, settings.proximity);
  const cell = settings.cellSize;
  const drive = pointer.inside ? 6500 * Math.tanh(speed / 900) * settings.strength : 0;
  const dirX = speed > 0.001 ? pointer.vx / speed : 0;
  const dirY = speed > 0.001 ? pointer.vy / speed : 0;
  const width = cell * 1.4;
  const radialWidth = width / SHOCK_TRAVEL;
  const active = shocks.map(shock => {
    if (shock.delayAt) {
      const band = Math.max(1 / 240, shock.band ?? 0.1);
      return {
        x: shock.x,
        y: shock.y,
        start: shock.start,
        front: 0,
        width: 0,
        band,
        delayAt: shock.delayAt,
        amplitude: settings.shockStrength * cell * 0.24,
        retireAt: shock.start + (shock.duration ?? Infinity)
      };
    }
    const front = (now - shock.start) * SHOCK_TRAVEL;
    const power = smootherstep(1 - front / Math.max(1, settings.shockRadius));
    return {
      x: shock.x,
      y: shock.y,
      start: shock.start,
      front,
      width,
      band: radialWidth,
      delayAt: null as ((x: number, y: number) => number) | null,
      amplitude: power * settings.shockStrength * cell * 0.24,
      retireAt: shock.start + (settings.shockRadius + width * 3) / SHOCK_TRAVEL
    };
  });
  const coupling = (Math.max(0, settings.tension) * 900) ** 2 / (cell * cell);
  const viscosity = Math.sqrt(coupling) * 0.06;
  const limit = Math.sqrt(stiffness + 8 * coupling) + damping + 8 * viscosity;
  const steps = Math.min(24, Math.max(1, Math.ceil(dt / Math.min(1 / 120, 1.2 / limit))));
  const h = dt / steps;
  const { cols, rows, count, rest, offset, velocity, force, wave } = field;

  for (let ci = 0; ci < cols; ci++) {
    for (let rj = 0; rj < rows; rj++) {
      const k = ci * rows + rj;
      const index = k * 2;
      const rx = rest[index];
      const ry = rest[index + 1];
      let ax = 0;
      let ay = 0;
      if (drive > 0) {
        const ex = rx + offset[index] - pointer.x;
        const ey = ry + offset[index + 1] - pointer.y;
        const distance = Math.hypot(ex, ey);
        if (distance < radius) {
          const weight = smootherstep(1 - distance / radius) * drive;
          const nx = distance > 0.001 ? ex / distance : 0;
          const ny = distance > 0.001 ? ey / distance : 0;
          ax += weight * (dirX + nx * 0.6);
          ay += weight * (dirY + ny * 0.6);
        }
      }
      let wx = 0;
      let wy = 0;
      let wvx = 0;
      let wvy = 0;
      for (const shock of active) {
        if (shock.amplitude <= 0) continue;
        const ex = rx - shock.x;
        const ey = ry - shock.y;
        const distance = Math.hypot(ex, ey);
        if (distance <= 0.001) continue;
        const u = shock.delayAt
          ? -(now - shock.start - shock.delayAt(rx, ry)) / shock.band
          : (distance - shock.front) / shock.width;
        if (Math.abs(u) < 3) {
          const nx = ex / distance;
          const ny = ey / distance;
          const profile = Math.exp(-u * u);
          const push = shock.amplitude * profile;
          const rate = (shock.amplitude * 2 * u * profile) / shock.band;
          wx += nx * push;
          wy += ny * push;
          wvx += nx * rate;
          wvy += ny * rate;
          ax += nx * push * stiffness * 0.35;
          ay += ny * push * stiffness * 0.35;
        }
      }
      force[index] = ax;
      force[index + 1] = ay;
      const target = k * 4;
      wave[target] = wx;
      wave[target + 1] = wy;
      wave[target + 2] = wvx;
      wave[target + 3] = wvy;
    }
  }

  const stride = rows * 2;
  for (let n = 0; n < steps; n++) {
    for (let ci = 0; ci < cols; ci++) {
      for (let rj = 0; rj < rows; rj++) {
        const k = ci * rows + rj;
        const index = k * 2;
        let ax = force[index] - stiffness * offset[index] - damping * velocity[index];
        let ay = force[index + 1] - stiffness * offset[index + 1] - damping * velocity[index + 1];
        if (coupling > 0) {
          let lx = -4 * offset[index];
          let ly = -4 * offset[index + 1];
          let mx = -4 * velocity[index];
          let my = -4 * velocity[index + 1];
          if (rj > 0) {
            lx += offset[index - 2];
            ly += offset[index - 1];
            mx += velocity[index - 2];
            my += velocity[index - 1];
          }
          if (rj < rows - 1) {
            lx += offset[index + 2];
            ly += offset[index + 3];
            mx += velocity[index + 2];
            my += velocity[index + 3];
          }
          if (ci > 0) {
            lx += offset[index - stride];
            ly += offset[index - stride + 1];
            mx += velocity[index - stride];
            my += velocity[index - stride + 1];
          }
          if (ci < cols - 1) {
            lx += offset[index + stride];
            ly += offset[index + stride + 1];
            mx += velocity[index + stride];
            my += velocity[index + stride + 1];
          }
          ax += coupling * lx + viscosity * mx;
          ay += coupling * ly + viscosity * my;
        }
        field.next[index] = velocity[index] + ax * h;
        field.next[index + 1] = velocity[index + 1] + ay * h;
      }
    }
    for (let i = 0; i < offset.length; i++) {
      velocity[i] = field.next[i];
      offset[i] += velocity[i] * h;
    }
  }

  for (let k = 0; k < count; k++) {
    const index = k * 2;
    const target = k * 4;
    field.energy[k] = Math.min(
      1,
      (Math.hypot(velocity[index] + wave[target + 2], velocity[index + 1] + wave[target + 3]) / 380) * 0.85 +
        (Math.hypot(offset[index] + wave[target], offset[index + 1] + wave[target + 1]) / (cell * 2.2)) * 0.35
    );
  }
  for (let i = shocks.length - 1; i >= 0; i--) {
    if (now > active[i].retireAt) shocks.splice(i, 1);
  }
  const decay = 1 - Math.exp(-dt / 0.08);
  pointer.vx -= pointer.vx * decay;
  pointer.vy -= pointer.vy * decay;

  if (shocks.length === 0 && Math.abs(pointer.vx) + Math.abs(pointer.vy) <= 1) {
    let quiet = true;
    for (let k = 0; k < count; k++) {
      const index = k * 2;
      if (
        Math.abs(offset[index]) > 0.02 ||
        Math.abs(offset[index + 1]) > 0.02 ||
        Math.abs(velocity[index]) > 0.5 ||
        Math.abs(velocity[index + 1]) > 0.5
      ) {
        quiet = false;
        break;
      }
    }
    if (quiet) {
      resetMotionField(field);
      pointer.vx = 0;
      pointer.vy = 0;
      return false;
    }
  }
  return true;
};
