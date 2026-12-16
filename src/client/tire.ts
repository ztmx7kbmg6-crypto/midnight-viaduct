import * as T from 'three';

/** Rounded sidewalls and a broad tread, centered on the axle (local X). */
export function tireGeometry(radius: number, width: number, segments = 64) {
  const shoulder = Math.min(radius * .105, width * .19);
  const half = width / 2;
  const bead = radius * .65;
  const profile = [
    [bead, -half * .73],
    [radius - shoulder * 1.7, -half * .99],
    [radius - shoulder * .78, -half],
    [radius - shoulder * .29, -half + shoulder * .36],
    [radius - shoulder * .05, -half + shoulder * .72],
    [radius, -half + shoulder * 1.32],
    [radius, half - shoulder * 1.32],
    [radius - shoulder * .05, half - shoulder * .72],
    [radius - shoulder * .29, half - shoulder * .36],
    [radius - shoulder * .78, half],
    [radius - shoulder * 1.7, half * .99],
    [bead, half * .73],
  ];
  return new T.LatheGeometry(profile.map(([r, x]) => new T.Vector2(r, x)), segments).rotateZ(-Math.PI / 2);
}

export function tireMaterial() {
  return new T.MeshStandardMaterial({ color: 0x202226, metalness: 0, roughness: .86 });
}
