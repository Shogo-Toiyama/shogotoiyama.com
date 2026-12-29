import { CylinderGeometry, Group, MathUtils, Mesh, Vector3 } from 'three';
import { Avatar } from './avatar';
import { DAIS } from './dais';
import { holo } from './material';
import { buildStage, stage } from './stage';

const MODEL = '/models/avatar.glb';
/** The body's arrival, in seconds: the light of the stones rises from `BEGUN`, and it stands complete at `APPEARING`. */
const BEGUN = 1.05;
const APPEARING = 3.6;

/**
 * About Me: a person projected from the eight crystals of the rift, which broke on the way in. The stones,
 * once they are made, stay in their stage for good; only the body comes and goes. It is nothing but light,
 * and can be walked into.
 */
export class Hologram {
  /** Its feet are at the origin, on top of the stage; +z is the way it faces. */
  readonly root = new Group();
  /** Stands in for it when something is pointed at: the real one has too many triangles. Never drawn. */
  readonly body = new Mesh(new CylinderGeometry(0.35, 0.35, 1.8).translate(0, 0.9, 0));
  private avatar: Avatar | null = null;
  private beam;
  /** How far the stones are made, and how long that takes. */
  private laid = 0;
  private laying = 0;
  /** Seconds into the body's arrival. */
  private since = 0;
  private wanted = false;
  private seconds = 0;
  private glitch = 0;
  private within = 0;

  /** `scale` is how much larger than life it is. */
  constructor(private calm: boolean, private scale: number) {
    const { pedestal, beam } = buildStage();
    this.beam = beam;
    pedestal.position.y = -DAIS.top.y;
    this.body.scale.setScalar(scale);
    this.body.visible = false;
    this.root.add(pedestal, this.body);
    pedestal.traverse((object) => (object.raycast = () => {}));
  }

  /** The crystals and their light stand without the body, should it not come. `height` is the person's own. */
  async load(height: number) {
    try {
      this.avatar = await Avatar.load(MODEL, height);
      holo.height.value = height * this.scale;
      this.avatar.root.scale.setScalar(this.scale);
      this.root.add(this.avatar.root);
      this.avatar.root.traverse((object) => (object.raycast = () => {}));
    } catch (error) {
      console.warn('The hologram has no body:', error);
    }
  }

  /** The shards of the rift come together in the sockets, over `seconds`. From then on the stones are there. */
  form(seconds: number) {
    this.laying = seconds;
    this.laid = this.calm || !seconds ? 1 : 0;
    stage.gather.value = this.laid;
  }

  /** Whether the body is to stand there. */
  show(wanted: boolean) {
    if (wanted === this.wanted) return;
    this.wanted = wanted;
    if (this.calm) this.since = wanted ? APPEARING : 0;
    else this.since = MathUtils.clamp(this.since, BEGUN, APPEARING);
  }

  /** Whether the body stands complete. */
  get whole() {
    return this.wanted && this.since >= APPEARING;
  }
  /** Whether the stones are whole. */
  get founded() {
    return this.laid >= 1;
  }
  /** How far the stones are there, and how strong the light of it all is, 0 to 1. */
  get stones() {
    return stage.gather.value;
  }
  get light() {
    return MathUtils.clamp(Math.max(stage.power.value, 0.5 * stage.gather.value), 0, 1);
  }

  /** A click disturbs the projection for a moment. */
  touch() {
    if (!this.calm) this.glitch = 1;
  }

  /** How far an eye in the world has gone into the body, 0 to 1. The body lets go of what it hides as it is entered. */
  surround(eye: Vector3, delta: number): number {
    const at = this.root.worldToLocal(eye.clone()).divideScalar(this.scale);
    // About as wide and as deep as someone standing at ease.
    const out = Math.hypot(at.x / 0.3, at.z / 0.22);
    const tall = holo.height.value / this.scale;
    const within = this.avatar && out < 1 && at.y > 0 && at.y < tall && holo.reveal.value > 0.7;
    // Never at once, however fast one runs through.
    this.within = MathUtils.clamp(this.within + (within ? delta : -delta) / 0.22, 0, 1);
    return (holo.inside.value = MathUtils.smoothstep(this.within, 0, 1));
  }

  update(delta: number) {
    this.seconds += delta;
    if (this.laying) this.laid = Math.min(1, this.laid + delta / this.laying);
    // It goes faster than it comes.
    this.since = Math.max(0, this.since + (this.wanted ? delta : -2.4 * delta));
    const { since } = this;
    const span = (from: number, to: number) => MathUtils.clamp((since - from) / (to - from), 0, 1);
    stage.time.value = holo.time.value = this.seconds;
    stage.gather.value = this.laid;
    stage.power.value = MathUtils.smoothstep(since, 1.1, 1.9) + 1.4 * Math.exp(-Math.max(since - 1.5, 0) * 3) * span(1.35, 1.5) * Number(this.wanted);
    holo.reveal.value = 1 - (1 - span(1.6, 3.4)) ** 2;
    this.glitch = MathUtils.damp(this.glitch, 0, 7, delta);
    holo.glitch.value = this.glitch + 0.25 * (1 - span(3.2, 3.7)) * span(1.6, 1.7);
    const here = since > BEGUN;
    this.beam.visible = here;
    this.root.updateWorldMatrix(true, false);
    if (!this.avatar) return;
    this.avatar.root.visible = here;
    if (!here) return;
    this.root.getWorldPosition(holo.base.value);
    this.avatar.update(delta);
  }
}
