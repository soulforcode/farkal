export interface View {
  el: HTMLElement;
  /** Sayfa kapanırsa iş yarım kalır mı? */
  active(): boolean;
  dispose(): void;
}
