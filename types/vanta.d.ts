declare module "vanta/dist/vanta.fog.min" {
  export interface VantaEffectInstance {
    destroy: () => void;
    resize?: () => void;
    setOptions?: (options: Record<string, unknown>) => void;
  }
  const FOG: (options: Record<string, unknown>) => VantaEffectInstance;
  export default FOG;
}

declare module "vanta/dist/vanta.waves.min" {
  export interface VantaEffectInstance {
    destroy: () => void;
    resize?: () => void;
    setOptions?: (options: Record<string, unknown>) => void;
  }
  const WAVES: (options: Record<string, unknown>) => VantaEffectInstance;
  export default WAVES;
}
