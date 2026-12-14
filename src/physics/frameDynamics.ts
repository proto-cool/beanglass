/**
 * Rigid-frame dynamics for the hourglass vessel itself:
 * - Smooth spring-driven 180° flips with subtle physical overshoot
 * - Direct pointer grab/rotate & shake inertia
 * - Crisp glass-tap shock impulses to break bean arches in the neck
 * - Computes exact non-inertial linear & rotational accelerations in hourglass-local space
 */
export interface FrameState {
  /** Current visual/physical rotation angle in radians (0 = upright, PI = inverted) */
  angle: number;
  /** Target rest angle when not being dragged */
  targetAngle: number;
  /** Angular velocity (rad/s) */
  omega: number;
  /** Angular acceleration (rad/s^2) */
  alpha: number;
  /** World-space shake/tap offset */
  offsetX: number;
  offsetY: number;
  /** World-space offset velocity */
  velX: number;
  velY: number;
  /** Local-space linear frame acceleration (applied as -a fictitious force inside hourglass) */
  localAccX: number;
  localAccY: number;
  /** Flip count (used to reset elapsed timer when inverted) */
  flipGeneration: number;
  /** Whether user is currently grabbing/tilting the hourglass frame */
  isDragging: boolean;
}

export class FrameDynamics {
  angle = 0;
  targetAngle = 0;
  omega = 0;
  alpha = 0;

  offsetX = 0;
  offsetY = 0;
  velX = 0;
  velY = 0;
  targetOffsetX = 0;
  targetOffsetY = 0;

  localAccX = 0;
  localAccY = 0;

  flipGeneration = 0;
  isDragging = false;
  private dragTargetAngle = 0;
  private lastParity = 0;

  /** Trigger a smooth 180° flip of the hourglass */
  flip(direction = 1): void {
    // Snap target to next multiple of PI
    const currentHalfTurns = Math.round(this.targetAngle / Math.PI);
    this.targetAngle = (currentHalfTurns + (direction >= 0 ? 1 : -1)) * Math.PI;
    // Slight lively angular kick so flip feels immediate and weighty
    this.omega += (direction >= 0 ? 1 : -1) * 1.4;
    this.updateFlipParity();
  }

  /** Deliver a sharp, satisfying physical tap/rattle impulse at a specific local spot on the glass */
  tapAt(localX: number, localY: number, strength = 1.0): void {
    const dir = localX >= 0 ? -1 : 1;
    // Transform subtle local shock into world frame recoil
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    const lvx = dir * 0.34 * strength;
    const lvy = -0.18 * strength * (localY >= 0 ? 1 : -0.6);
    this.velX += c * lvx - s * lvy;
    this.velY += s * lvx + c * lvy;
    this.omega += (localX * lvy - localY * lvx) * 2.2 + dir * 0.75 * strength;
  }

  /** Deliver a sharp, satisfying physical tap/rattle impulse to dislodge jammed bean arches */
  tap(side = 1, strength = 1.0): void {
    const dir = side >= 0 ? 1 : -1;
    this.velX += dir * 0.42 * strength;
    this.velY -= 0.34 * strength;
    this.omega += dir * 1.35 * strength;
  }

  /** Shake vigorously */
  shake(strength = 1.0): void {
    const sign = Math.random() < 0.5 ? -1 : 1;
    this.velX += sign * (0.65 + Math.random() * 0.35) * strength;
    this.velY += (Math.random() - 0.5) * 0.55 * strength;
    this.omega += sign * (1.8 + Math.random() * 1.2) * strength;
  }

  startDrag(pointerAngle: number): void {
    this.isDragging = true;
    this.dragTargetAngle = this.angle;
    this._lastPointerAngle = pointerAngle;
  }

  private _lastPointerAngle = 0;

  updateDrag(pointerAngle: number, deltaOffsetX: number, deltaOffsetY: number): void {
    if (!this.isDragging) return;
    let dAngle = pointerAngle - this._lastPointerAngle;
    // Shortest arc unwrap
    while (dAngle > Math.PI) dAngle -= Math.PI * 2;
    while (dAngle < -Math.PI) dAngle += Math.PI * 2;
    this._lastPointerAngle = pointerAngle;
    this.dragTargetAngle += dAngle;

    // Gentle compliant drag translation (shaking the hourglass laterally!)
    this.targetOffsetX = Math.max(-0.22, Math.min(0.22, this.targetOffsetX + deltaOffsetX * 0.55));
    this.targetOffsetY = Math.max(-0.16, Math.min(0.16, this.targetOffsetY + deltaOffsetY * 0.55));
  }

  endDrag(snapToUprightOrInverted = true): void {
    if (!this.isDragging) return;
    this.isDragging = false;
    this.targetOffsetX = 0;
    this.targetOffsetY = 0;
    if (snapToUprightOrInverted) {
      // Snap to nearest upright/inverted rest pose (multiple of PI) if within 50° of vertical,
      // otherwise let it rest freely at tilted angle or snap gently to nearest 180°
      const nearestHalfTurn = Math.round(this.angle / Math.PI) * Math.PI;
      this.targetAngle = nearestHalfTurn;
    } else {
      this.targetAngle = this.angle;
    }
    this.updateFlipParity();
  }

  reset(): void {
    this.angle = 0;
    this.targetAngle = 0;
    this.omega = 0;
    this.alpha = 0;
    this.offsetX = 0;
    this.offsetY = 0;
    this.velX = 0;
    this.velY = 0;
    this.targetOffsetX = 0;
    this.targetOffsetY = 0;
    this.localAccX = 0;
    this.localAccY = 0;
    this.isDragging = false;
    this.lastParity = 0;
    this.flipGeneration++;
  }

  private updateFlipParity(): void {
    const parity = ((Math.round(this.targetAngle / Math.PI) % 2) + 2) % 2;
    if (parity !== this.lastParity) {
      this.lastParity = parity;
      this.flipGeneration++;
    }
  }

  step(dt: number): FrameState {
    const safeDt = Math.min(dt, 0.033);

    // Rotational spring-damper
    const goalAngle = this.isDragging ? this.dragTargetAngle : this.targetAngle;
    const kRot = this.isDragging ? 140.0 : 34.0;
    const dRot = this.isDragging ? 17.5 : 8.8;
    const angErr = goalAngle - this.angle;
    const rawAlpha = angErr * kRot - this.omega * dRot;
    this.alpha = Math.max(-120, Math.min(120, rawAlpha));
    this.omega += this.alpha * safeDt;
    this.omega = Math.max(-18, Math.min(18, this.omega));
    this.angle += this.omega * safeDt;

    // Translational spring-damper (returns hourglass to center after shake/tap)
    if (!this.isDragging) {
      this.targetOffsetX *= Math.exp(-12 * safeDt);
      this.targetOffsetY *= Math.exp(-12 * safeDt);
    } else {
      this.targetOffsetX *= Math.exp(-3.5 * safeDt);
      this.targetOffsetY *= Math.exp(-3.5 * safeDt);
    }

    const kPos = this.isDragging ? 160.0 : 210.0;
    const dPos = this.isDragging ? 18.0 : 18.5;
    const accWorldX = (this.targetOffsetX - this.offsetX) * kPos - this.velX * dPos;
    const accWorldY = (this.targetOffsetY - this.offsetY) * kPos - this.velY * dPos;

    this.velX += accWorldX * safeDt;
    this.velY += accWorldY * safeDt;
    this.offsetX += this.velX * safeDt;
    this.offsetY += this.velY * safeDt;

    // Rotate world linear acceleration into hourglass-local space: R(-angle) * a_world
    // (Clamp peak acceleration so huge sudden shakes feel physical without tunneling)
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    const clampedAx = Math.max(-35, Math.min(35, accWorldX));
    const clampedAy = Math.max(-35, Math.min(35, accWorldY));
    this.localAccX = c * clampedAx + s * clampedAy;
    this.localAccY = -s * clampedAx + c * clampedAy;

    return {
      angle: this.angle,
      targetAngle: this.targetAngle,
      omega: this.omega,
      alpha: this.alpha,
      offsetX: this.offsetX,
      offsetY: this.offsetY,
      velX: this.velX,
      velY: this.velY,
      localAccX: this.localAccX,
      localAccY: this.localAccY,
      flipGeneration: this.flipGeneration,
      isDragging: this.isDragging,
    };
  }
}
