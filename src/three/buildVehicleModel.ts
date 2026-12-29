import * as THREE from 'three';
import { getVehicle3DSpec, type Vehicle3DSpec } from './vehicleSpecs';

export interface BuiltVehicleModel {
  group: THREE.Group;
  batteryFillMesh: THREE.Mesh;
  batteryFullLength: number;
  batteryBaseX: number;
  batteryGlowMat: THREE.MeshStandardMaterial;
  floorRingMat: THREE.MeshBasicMaterial;
  updateBattery: (socPct: number, accentHex: string) => void;
  dispose: () => void;
}

interface SharedMaterials {
  paint: THREE.MeshPhysicalMaterial;
  roof: THREE.MeshPhysicalMaterial;
  accent: THREE.MeshStandardMaterial;
  cladding: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  rubber: THREE.MeshStandardMaterial;
  alloy: THREE.MeshStandardMaterial;
  darkAlloy: THREE.MeshStandardMaterial;
  headlight: THREE.MeshStandardMaterial;
  taillight: THREE.MeshStandardMaterial;
  batteryHousing: THREE.MeshStandardMaterial;
  batteryGlow: THREE.MeshStandardMaterial;
  floorRing: THREE.MeshBasicMaterial;
}

function createExtrudedProfile(
  points: [number, number][],
  depth: number,
  bevelSize = 0.04,
  bevelThickness = 0.04
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.05, depth - bevelThickness * 2),
    bevelEnabled: bevelSize > 0,
    bevelThickness,
    bevelSize,
    bevelSegments: 3,
    curveSegments: 8,
  });
  geo.translate(0, 0, -(depth - bevelThickness * 2) / 2);
  geo.computeVertexNormals();
  return geo;
}

function createWheel(
  radius: number,
  width: number,
  mats: SharedMaterials,
  aero: boolean,
  isBike = false
): THREE.Group {
  const g = new THREE.Group();

  // Tire tread cylinder (axis along Z)
  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 28);
  tireGeo.rotateX(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, mats.rubber);
  tire.castShadow = true;
  tire.receiveShadow = true;
  g.add(tire);

  // Sidewall lip
  const rimRadius = radius * (isBike ? 0.68 : 0.62);
  const rimGeo = new THREE.CylinderGeometry(rimRadius, rimRadius, width + 0.012, 24);
  rimGeo.rotateX(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, aero ? mats.darkAlloy : mats.alloy);
  g.add(rim);

  // Brake disc inside wheel
  const discGeo = new THREE.CylinderGeometry(rimRadius * 0.72, rimRadius * 0.72, width * 0.35, 20);
  discGeo.rotateX(Math.PI / 2);
  const disc = new THREE.Mesh(discGeo, mats.alloy);
  g.add(disc);

  // Spokes / Aero blades on both outward faces
  const spokeCount = aero ? 5 : isBike ? 6 : 5;
  const spokeGeo = new THREE.BoxGeometry(
    rimRadius * (aero ? 0.36 : 0.16),
    rimRadius * 1.72,
    0.022
  );
  for (let i = 0; i < spokeCount; i++) {
    const angle = (i * Math.PI) / (spokeCount / 2);
    for (const side of [-1, 1]) {
      const spoke = new THREE.Mesh(spokeGeo, mats.alloy);
      spoke.rotation.z = angle + (aero ? 0.22 : 0);
      spoke.position.z = side * (width / 2 + 0.008);
      g.add(spoke);
    }
  }

  // Center hub cap
  const hubGeo = new THREE.CylinderGeometry(rimRadius * 0.22, rimRadius * 0.22, width + 0.032, 16);
  hubGeo.rotateX(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, mats.accent);
  g.add(hub);

  return g;
}

function addCarLights(
  group: THREE.Group,
  spec: Vehicle3DSpec,
  frontX: number,
  rearX: number,
  lightY: number,
  mats: SharedMaterials
) {
  const halfW = spec.width / 2;

  // Front headlights
  if (spec.frontLight === 'pixel') {
    const pGeo = new THREE.BoxGeometry(0.055, 0.06, 0.07);
    for (let side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const px = new THREE.Mesh(pGeo, mats.headlight);
        px.position.set(frontX + 0.015, lightY + 0.03, side * (halfW - 0.16 - i * 0.095));
        group.add(px);
      }
    }
  } else if (spec.frontLight === 'bar') {
    const barGeo = new THREE.BoxGeometry(0.05, 0.055, spec.width * 0.86);
    const bar = new THREE.Mesh(barGeo, mats.headlight);
    bar.position.set(frontX + 0.02, lightY + 0.07, 0);
    group.add(bar);
    // Lower headlamp pods
    const podGeo = new THREE.BoxGeometry(0.05, 0.08, 0.16);
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(podGeo, mats.headlight);
      pod.position.set(frontX + 0.015, lightY - 0.07, side * (halfW - 0.2));
      group.add(pod);
    }
  } else if (spec.frontLight === 'twin') {
    const ringGeo = new THREE.BoxGeometry(0.06, 0.065, 0.18);
    for (const side of [-1, 1]) {
      const l1 = new THREE.Mesh(ringGeo, mats.headlight);
      l1.position.set(frontX + 0.015, lightY, side * (halfW - 0.22));
      group.add(l1);
      // Signature twin kidney/grille bezel
      const grilleGeo = new THREE.BoxGeometry(0.04, 0.20, 0.18);
      const grille = new THREE.Mesh(grilleGeo, mats.darkAlloy);
      grille.position.set(frontX + 0.018, lightY - 0.08, side * 0.115);
      group.add(grille);
    }
  } else if (spec.frontLight === 'split') {
    const drlGeo = new THREE.BoxGeometry(0.055, 0.045, 0.26);
    const mainGeo = new THREE.BoxGeometry(0.055, 0.09, 0.15);
    for (const side of [-1, 1]) {
      const drl = new THREE.Mesh(drlGeo, mats.headlight);
      drl.position.set(frontX + 0.018, lightY + 0.08, side * (halfW - 0.21));
      group.add(drl);
      const main = new THREE.Mesh(mainGeo, mats.headlight);
      main.position.set(frontX + 0.015, lightY - 0.07, side * (halfW - 0.20));
      group.add(main);
    }
  } else {
    // Sleek swept blade headlamps
    const bladeGeo = new THREE.BoxGeometry(0.11, 0.055, 0.26);
    for (const side of [-1, 1]) {
      const blade = new THREE.Mesh(bladeGeo, mats.headlight);
      blade.position.set(frontX - 0.01, lightY + 0.02, side * (halfW - 0.21));
      blade.rotation.y = side * -0.18;
      group.add(blade);
    }
  }

  // Rear taillights
  if (spec.rearLight === 'pixel') {
    const pGeo = new THREE.BoxGeometry(0.05, 0.055, 0.065);
    for (let i = -5; i <= 5; i++) {
      if (Math.abs(i) < 2) continue;
      const px = new THREE.Mesh(pGeo, mats.taillight);
      px.position.set(rearX - 0.01, lightY + 0.08, i * 0.095);
      group.add(px);
    }
  } else if (spec.rearLight === 'bar') {
    const barGeo = new THREE.BoxGeometry(0.05, 0.055, spec.width * 0.88);
    const bar = new THREE.Mesh(barGeo, mats.taillight);
    bar.position.set(rearX - 0.018, lightY + 0.09, 0);
    group.add(bar);
  } else {
    const podGeo = new THREE.BoxGeometry(0.055, 0.068, 0.26);
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(podGeo, mats.taillight);
      pod.position.set(rearX - 0.016, lightY + 0.08, side * (halfW - 0.22));
      group.add(pod);
    }
  }
}

function buildFourWheeler(group: THREE.Group, spec: Vehicle3DSpec, mats: SharedMaterials) {
  const L = spec.length;
  const W = spec.width;
  const hL = L / 2;
  const gc = spec.groundClearance;
  const bH = spec.bodyHeight;
  const rH = spec.roofHeight;
  const axleX = (L * spec.wheelbaseRatio) / 2;

  const frontNose = hL;
  const hoodEnd = hL - L * spec.hoodRatio;
  const rearTopX = -hL + 0.14 + spec.rearRake * 0.56;
  const roofPeakX = -0.18 + (spec.rearRake < 0.3 ? -0.12 : 0.05);

  // 1. Lower sculpted body hull (extruded profile along X-Y)
  const lowerProfile: [number, number][] = [
    [-hL + 0.06, gc],
    [hL - 0.08, gc],
    [frontNose, gc + 0.12],
    [frontNose - 0.05, gc + bH * 0.82],
    [hoodEnd, gc + bH],
    [-hL + 0.08, gc + bH * 1.04],
    [-hL, gc + bH * 0.72],
    [-hL + 0.02, gc + 0.16],
  ];
  const lowerGeo = createExtrudedProfile(lowerProfile, W, 0.05, 0.05);
  const lowerBody = new THREE.Mesh(lowerGeo, mats.paint);
  lowerBody.castShadow = true;
  lowerBody.receiveShadow = true;
  group.add(lowerBody);

  // 2. Side lower cladding skirt (SUVs/crossovers)
  if (spec.cladding) {
    const skirtGeo = new THREE.BoxGeometry(L * 0.94, 0.12, W + 0.025);
    const skirt = new THREE.Mesh(skirtGeo, mats.cladding);
    skirt.position.set(0, gc + 0.04, 0);
    skirt.castShadow = true;
    group.add(skirt);

    // Wheel arch flares (left & right upper half-arches strictly over +Y of each tire)
    const archGeo = new THREE.TorusGeometry(
      spec.wheelRadius + 0.042,
      0.036,
      8,
      22,
      Math.PI
    );
    for (const ax of [-axleX, axleX]) {
      for (const side of [-1, 1]) {
        const arch = new THREE.Mesh(archGeo, mats.cladding);
        arch.position.set(ax, spec.wheelRadius, side * (W / 2 + 0.004));
        group.add(arch);
      }
    }
  }

  // 3. Dark glass greenhouse cabin
  const cabinProfile: [number, number][] = [
    [hoodEnd + 0.06, gc + bH - 0.02],
    [hoodEnd - 0.42, gc + bH + rH],
    [roofPeakX, gc + bH + rH + 0.03],
    [rearTopX, gc + bH + rH * (spec.rearRake > 0.65 ? 0.76 : 0.96)],
    [-hL + 0.09, gc + bH + 0.02],
  ];
  const glassGeo = createExtrudedProfile(cabinProfile, W * 0.86, 0.03, 0.03);
  const greenhouse = new THREE.Mesh(glassGeo, mats.glass);
  greenhouse.castShadow = true;
  group.add(greenhouse);

  // 4. Sculpted roof cap panel (either body paint or contrast two-tone black)
  const roofProfile: [number, number][] = [
    [hoodEnd - 0.40, gc + bH + rH - 0.015],
    [roofPeakX, gc + bH + rH + 0.038],
    [rearTopX, gc + bH + rH * (spec.rearRake > 0.65 ? 0.76 : 0.96)],
    [rearTopX - 0.04, gc + bH + rH * (spec.rearRake > 0.65 ? 0.72 : 0.92)],
    [hoodEnd - 0.44, gc + bH + rH - 0.05],
  ];
  const roofGeo = createExtrudedProfile(roofProfile, W * 0.80, 0.02, 0.025);
  const roofCap = new THREE.Mesh(roofGeo, mats.roof);
  roofCap.castShadow = true;
  group.add(roofCap);

  // 5. Roof rails (SUVs)
  if (spec.roofRails) {
    const railLen = Math.max(0.7, Math.abs(hoodEnd - 0.45 - rearTopX) * 0.9);
    const railGeo = new THREE.BoxGeometry(railLen, 0.04, 0.04);
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(railGeo, mats.alloy);
      rail.position.set(
        (hoodEnd - 0.42 + rearTopX) / 2,
        gc + bH + rH + 0.055,
        side * (W * 0.34)
      );
      group.add(rail);
    }
  }

  // 6. Rear lip / roof spoiler
  if (spec.spoiler) {
    const spGeo = new THREE.BoxGeometry(0.18, 0.036, W * 0.78);
    const sp = new THREE.Mesh(spGeo, mats.accent);
    const spY =
      spec.archetype === 'sedan' || spec.rearRake > 0.75
        ? gc + bH + 0.04
        : gc + bH + rH * 0.96;
    const spX =
      spec.archetype === 'sedan' || spec.rearRake > 0.75 ? -hL + 0.14 : rearTopX - 0.03;
    sp.position.set(spX, spY, 0);
    sp.rotation.z = 0.14;
    group.add(sp);
  }

  // 7. Side wing mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.14, 0.07, 0.12);
  for (const side of [-1, 1]) {
    const m = new THREE.Mesh(mirrorGeo, mats.roof);
    m.position.set(hoodEnd - 0.08, gc + bH + 0.08, side * (W * 0.50 + 0.04));
    group.add(m);
  }

  // 8. Front & rear lights
  addCarLights(group, spec, frontNose - 0.03, -hL + 0.03, gc + bH * 0.72, mats);

  // 9. Lower rear diffuser / skid plate
  const diffGeo = new THREE.BoxGeometry(0.10, 0.10, W * 0.76);
  const diff = new THREE.Mesh(diffGeo, mats.cladding);
  diff.position.set(-hL + 0.02, gc + 0.04, 0);
  group.add(diff);

  // 10. Four grounded wheels
  for (const ax of [-axleX, axleX]) {
    for (const side of [-1, 1]) {
      const wheel = createWheel(spec.wheelRadius, spec.wheelWidth, mats, spec.aeroWheels);
      wheel.position.set(ax, spec.wheelRadius, side * (W / 2 - spec.wheelWidth * 0.25));
      group.add(wheel);
    }
  }

  // Return battery pack geometry placement
  const batLen = L * spec.wheelbaseRatio * 0.78;
  const batGeo = new THREE.BoxGeometry(batLen, 0.065, W * 0.72);
  const batHousing = new THREE.Mesh(batGeo, mats.batteryHousing);
  batHousing.position.set(0, gc - 0.02, 0);
  group.add(batHousing);

  const glowGeo = new THREE.BoxGeometry(batLen - 0.08, 0.038, W * 0.78);
  const batteryFill = new THREE.Mesh(glowGeo, mats.batteryGlow);
  batteryFill.position.set(0, gc - 0.02, 0);
  group.add(batteryFill);

  return { batteryFill, batteryFullLength: batLen - 0.08, batteryBaseX: -(batLen - 0.08) / 2 };
}

function buildTwoWheeler(group: THREE.Group, spec: Vehicle3DSpec, mats: SharedMaterials) {
  const L = spec.length;
  const axleX = (L * spec.wheelbaseRatio) / 2;
  const wr = spec.wheelRadius;
  const ww = spec.wheelWidth;
  const isScooter = spec.archetype === 'scooter' || spec.archetype === 'classic_scooter';
  const isClassic = spec.archetype === 'classic_scooter';

  // Front & Rear grounded wheels
  const frontWheel = createWheel(wr, ww, mats, spec.aeroWheels, true);
  frontWheel.position.set(axleX, wr, 0);
  group.add(frontWheel);

  const rearWheel = createWheel(wr, ww * 1.15, mats, spec.aeroWheels, true);
  rearWheel.position.set(-axleX, wr, 0);
  group.add(rearWheel);

  // Front telescopic fork tubes
  const forkGeo = new THREE.CylinderGeometry(0.028, 0.024, wr * 2.15, 10);
  for (const side of [-1, 1]) {
    const fork = new THREE.Mesh(forkGeo, mats.alloy);
    fork.position.set(axleX - 0.14, wr * 1.65, side * (ww * 0.65));
    fork.rotation.z = 0.28;
    group.add(fork);
  }

  // Handlebar & grips
  const barGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.78, 12);
  barGeo.rotateX(Math.PI / 2);
  const barY = isScooter ? wr * 3.15 : wr * 2.48;
  const barX = isScooter ? axleX - 0.34 : axleX - 0.32;
  const bar = new THREE.Mesh(barGeo, mats.darkAlloy);
  bar.position.set(barX, barY, 0);
  group.add(bar);

  // Side mirrors
  const stemGeo = new THREE.CylinderGeometry(0.01, 0.01, 0.20, 8);
  const mHeadGeo = new THREE.BoxGeometry(0.05, 0.08, 0.13);
  for (const side of [-1, 1]) {
    const stem = new THREE.Mesh(stemGeo, mats.darkAlloy);
    stem.position.set(barX, barY + 0.11, side * 0.32);
    stem.rotation.x = side * -0.25;
    group.add(stem);
    const mh = new THREE.Mesh(mHeadGeo, mats.darkAlloy);
    mh.position.set(barX, barY + 0.21, side * 0.36);
    group.add(mh);
  }

  // TFT dash screen
  const dashGeo = new THREE.BoxGeometry(0.04, 0.10, 0.16);
  const dash = new THREE.Mesh(dashGeo, mats.glass);
  dash.position.set(barX + 0.05, barY + 0.05, 0);
  dash.rotation.z = -0.35;
  group.add(dash);

  let batLen = 0.68;
  let batY = 0.26;
  let batX = 0;

  if (isScooter) {
    // Sculpted scooter floorboard + rear body + front apron
    const profile: [number, number][] = isClassic
      ? [
          [-axleX - 0.18, wr + 0.14],
          [-axleX + 0.34, wr + 0.10],
          [axleX - 0.56, wr * 0.72],
          [axleX - 0.20, wr * 0.78],
          [axleX - 0.08, wr * 2.15],
          [axleX - 0.26, wr * 2.85],
          [axleX - 0.42, wr * 2.65],
          [axleX - 0.36, wr * 1.15],
          [-0.08, wr * 1.15],
          [-0.22, wr + 0.42],
          [-axleX - 0.16, wr + 0.46],
        ]
      : [
          [-axleX - 0.20, wr + 0.18],
          [-axleX + 0.36, wr + 0.08],
          [axleX - 0.52, wr * 0.70],
          [axleX - 0.18, wr * 0.74],
          [axleX - 0.02, wr * 2.08],
          [axleX - 0.24, wr * 2.80],
          [axleX - 0.40, wr * 2.62],
          [axleX - 0.34, wr * 1.10],
          [-0.10, wr * 1.08],
          [-0.28, wr + 0.48],
          [-axleX - 0.26, wr + 0.52],
        ];
    const bodyGeo = createExtrudedProfile(profile, spec.width * 0.62, 0.035, 0.04);
    const body = new THREE.Mesh(bodyGeo, mats.paint);
    body.castShadow = true;
    group.add(body);

    // Padded sculpted seat
    const seatGeo = createExtrudedProfile(
      [
        [-axleX - 0.12, wr + 0.47],
        [-0.04, wr + 0.43],
        [-0.08, wr + 0.56],
        [-axleX - 0.08, wr + 0.58],
      ],
      spec.width * 0.52,
      0.03,
      0.03
    );
    const seat = new THREE.Mesh(seatGeo, mats.cladding);
    group.add(seat);

    // Front headlamp
    const hlPos = new THREE.Vector3(axleX - 0.05, wr * 2.1, 0);
    if (spec.frontLight === 'round') {
      const hlGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.06, 20);
      hlGeo.rotateZ(Math.PI / 2);
      const hl = new THREE.Mesh(hlGeo, mats.headlight);
      hl.position.copy(hlPos);
      group.add(hl);
    } else {
      const hlGeo = new THREE.BoxGeometry(0.08, 0.07, 0.24);
      const hl = new THREE.Mesh(hlGeo, mats.headlight);
      hl.position.copy(hlPos);
      group.add(hl);
    }

    // Rear taillight
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.22), mats.taillight);
    tl.position.set(-axleX - 0.22, wr + 0.46, 0);
    group.add(tl);

    batLen = 0.56;
    batY = wr * 0.72;
    batX = 0.02;
  } else {
    // Aggressive electric motorcycle (F77 / RV400 / Rorr)
    const isSport = spec.archetype === 'sport_bike';
    const fairingProfile: [number, number][] = isSport
      ? [
          [-axleX - 0.16, wr + 0.44],
          [-0.22, wr + 0.34],
          [0.14, wr + 0.02],
          [axleX - 0.10, wr + 0.28],
          [axleX + 0.08, wr + 0.50],
          [axleX - 0.24, wr + 0.72],
          [-0.08, wr + 0.62],
          [-axleX - 0.08, wr + 0.60],
        ]
      : [
          [-axleX - 0.12, wr + 0.38],
          [-0.18, wr + 0.28],
          [0.24, wr + 0.06],
          [axleX - 0.28, wr + 0.46],
          [0.18, wr + 0.66],
          [-0.16, wr + 0.52],
          [-axleX - 0.10, wr + 0.46],
        ];
    const bodyGeo = createExtrudedProfile(fairingProfile, 0.34, 0.03, 0.03);
    const body = new THREE.Mesh(bodyGeo, mats.paint);
    body.castShadow = true;
    group.add(body);

    // Seat pad
    const seat = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.09, 0.26),
      mats.cladding
    );
    seat.position.set(-0.36, wr + 0.51, 0);
    seat.rotation.z = -0.08;
    group.add(seat);

    // Swingarm connecting rear axle
    const swingGeo = new THREE.BoxGeometry(axleX * 0.9, 0.06, 0.24);
    const swing = new THREE.Mesh(swingGeo, mats.darkAlloy);
    swing.position.set(-axleX * 0.5, wr + 0.04, 0);
    group.add(swing);

    // Headlight
    const hlGeo = isSport
      ? new THREE.BoxGeometry(0.10, 0.09, 0.22)
      : new THREE.CylinderGeometry(0.11, 0.11, 0.08, 20);
    if (!isSport) hlGeo.rotateZ(Math.PI / 2);
    const hl = new THREE.Mesh(hlGeo, mats.headlight);
    hl.position.set(axleX - (isSport ? 0.0 : 0.20), wr + 0.52, 0);
    group.add(hl);

    // Tail LED
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 0.16), mats.taillight);
    tl.position.set(-axleX - 0.14, wr + 0.55, 0);
    group.add(tl);

    batLen = 0.54;
    batY = wr + 0.20;
    batX = 0.06;
  }

  const batGeo = new THREE.BoxGeometry(batLen, 0.16, 0.28);
  const batHousing = new THREE.Mesh(batGeo, mats.batteryHousing);
  batHousing.position.set(batX, batY, 0);
  group.add(batHousing);

  const glowGeo = new THREE.BoxGeometry(batLen - 0.06, 0.06, 0.32);
  const batteryFill = new THREE.Mesh(glowGeo, mats.batteryGlow);
  batteryFill.position.set(batX, batY, 0);
  group.add(batteryFill);

  return {
    batteryFill,
    batteryFullLength: batLen - 0.06,
    batteryBaseX: batX - (batLen - 0.06) / 2,
  };
}

function buildThreeWheeler(group: THREE.Group, spec: Vehicle3DSpec, mats: SharedMaterials) {
  const L = spec.length;
  const W = spec.width;
  const hL = L / 2;
  const wr = spec.wheelRadius;
  const ww = spec.wheelWidth;
  const gc = spec.groundClearance;
  const isCargo = spec.archetype === 'cargo_3w';

  // Tripod wheels: 1 front center, 2 rear wide
  const fw = createWheel(wr, ww, mats, false);
  fw.position.set(hL * 0.72, wr, 0);
  group.add(fw);

  for (const side of [-1, 1]) {
    const rw = createWheel(wr, ww, mats, false);
    rw.position.set(-hL * 0.62, wr, side * (W / 2 - ww * 0.2));
    group.add(rw);
  }

  // Lower body shell
  const bodyGeo = new THREE.BoxGeometry(L * 0.86, spec.bodyHeight * 0.78, W * 0.92);
  const body = new THREE.Mesh(bodyGeo, mats.paint);
  body.position.set(-0.08, gc + spec.bodyHeight * 0.38, 0);
  body.castShadow = true;
  group.add(body);

  // Curved front windshield apron
  const noseGeo = createExtrudedProfile(
    [
      [hL * 0.34, gc],
      [hL * 0.90, gc + 0.08],
      [hL * 0.84, gc + spec.bodyHeight + 0.16],
      [hL * 0.44, gc + spec.bodyHeight + 0.82],
      [hL * 0.34, gc + spec.bodyHeight + 0.82],
    ],
    W * 0.72,
    0.03,
    0.03
  );
  const nose = new THREE.Mesh(noseGeo, mats.paint);
  nose.castShadow = true;
  group.add(nose);

  // Windshield glass
  const ws = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.56, W * 0.66), mats.glass);
  ws.position.set(hL * 0.60, gc + spec.bodyHeight + 0.44, 0);
  ws.rotation.z = 0.26;
  group.add(ws);

  if (isCargo) {
    // Tall enclosed cargo box
    const box = new THREE.Mesh(new THREE.BoxGeometry(L * 0.58, 1.05, W * 0.98), mats.roof);
    box.position.set(-hL * 0.34, gc + spec.bodyHeight + 0.44, 0);
    box.castShadow = true;
    group.add(box);
    // Cab roof cap
    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, W * 0.80), mats.paint);
    cabRoof.position.set(hL * 0.28, gc + spec.bodyHeight + 0.84, 0);
    group.add(cabRoof);
  } else {
    // Iconic rounded passenger canopy roof
    const canopyGeo = createExtrudedProfile(
      [
        [-hL + 0.10, gc + spec.bodyHeight + 0.12],
        [-hL + 0.14, gc + spec.bodyHeight + 0.80],
        [hL * 0.40, gc + spec.bodyHeight + 0.82],
        [hL * 0.44, gc + spec.bodyHeight + 0.70],
        [-hL + 0.20, gc + spec.bodyHeight + 0.68],
        [-hL + 0.18, gc + spec.bodyHeight + 0.12],
      ],
      W * 0.88,
      0.03,
      0.03
    );
    const canopy = new THREE.Mesh(canopyGeo, mats.roof);
    canopy.castShadow = true;
    group.add(canopy);
    // Side canopy pillars
    const pillarGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.72, 8);
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(pillarGeo, mats.darkAlloy);
      p.position.set(0.08, gc + spec.bodyHeight + 0.40, side * (W * 0.42));
      group.add(p);
    }
  }

  // Front round headlamp
  const hlGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.05, 20);
  hlGeo.rotateZ(Math.PI / 2);
  const hl = new THREE.Mesh(hlGeo, mats.headlight);
  hl.position.set(hL * 0.88, gc + 0.46, 0);
  group.add(hl);

  // Rear lights
  for (const side of [-1, 1]) {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.18), mats.taillight);
    tl.position.set(-hL * 0.84, gc + 0.40, side * (W * 0.34));
    group.add(tl);
  }

  const batLen = L * 0.48;
  const batHousing = new THREE.Mesh(
    new THREE.BoxGeometry(batLen, 0.08, W * 0.62),
    mats.batteryHousing
  );
  batHousing.position.set(-0.1, gc - 0.02, 0);
  group.add(batHousing);

  const batteryFill = new THREE.Mesh(
    new THREE.BoxGeometry(batLen - 0.06, 0.045, W * 0.68),
    mats.batteryGlow
  );
  batteryFill.position.set(-0.1, gc - 0.02, 0);
  group.add(batteryFill);

  return { batteryFill, batteryFullLength: batLen - 0.06, batteryBaseX: -0.1 - (batLen - 0.06) / 2 };
}

function buildBus(group: THREE.Group, spec: Vehicle3DSpec, mats: SharedMaterials) {
  const L = spec.length;
  const W = spec.width;
  const hL = L / 2;
  const gc = spec.groundClearance;
  const totalH = spec.bodyHeight + spec.roofHeight;
  const axleX = (L * spec.wheelbaseRatio) / 2;

  // Main sleek coach body
  const profile: [number, number][] = [
    [-hL + 0.06, gc],
    [hL - 0.06, gc],
    [hL, gc + 0.12],
    [hL, gc + totalH - 0.16],
    [hL - 0.14, gc + totalH],
    [-hL + 0.08, gc + totalH],
    [-hL, gc + totalH - 0.10],
    [-hL, gc + 0.12],
  ];
  const bodyGeo = createExtrudedProfile(profile, W, 0.045, 0.05);
  const body = new THREE.Mesh(bodyGeo, mats.paint);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Panoramic dark wraparound glass band
  const glassBand = new THREE.Mesh(
    new THREE.BoxGeometry(L * 0.96, spec.roofHeight * 0.72, W + 0.015),
    mats.glass
  );
  glassBand.position.set(0.03, gc + spec.bodyHeight + spec.roofHeight * 0.28, 0);
  group.add(glassBand);

  // Front windshield
  const ws = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, totalH * 0.56, W * 0.88),
    mats.glass
  );
  ws.position.set(hL + 0.005, gc + totalH * 0.62, 0);
  group.add(ws);

  // Rooftop EV battery & HVAC aerodynamic pod
  const pod = new THREE.Mesh(
    new THREE.BoxGeometry(L * 0.56, 0.15, W * 0.72),
    mats.accent
  );
  pod.position.set(-0.08, gc + totalH + 0.07, 0);
  pod.castShadow = true;
  group.add(pod);

  // Accent stripe along beltline
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(L * 0.92, 0.045, W + 0.025),
    mats.accent
  );
  stripe.position.set(0, gc + spec.bodyHeight * 0.78, 0);
  group.add(stripe);

  // Wheels (front single, rear twin look)
  for (const ax of [-axleX, axleX]) {
    for (const side of [-1, 1]) {
      const wheel = createWheel(spec.wheelRadius, spec.wheelWidth, mats, false);
      wheel.position.set(ax, spec.wheelRadius, side * (W / 2 - spec.wheelWidth * 0.18));
      group.add(wheel);
    }
  }

  addCarLights(group, spec, hL, -hL, gc + 0.34, mats);

  const batLen = L * 0.44;
  const batHousing = new THREE.Mesh(
    new THREE.BoxGeometry(batLen, 0.07, W * 0.78),
    mats.batteryHousing
  );
  batHousing.position.set(0, gc - 0.015, 0);
  group.add(batHousing);

  const batteryFill = new THREE.Mesh(
    new THREE.BoxGeometry(batLen - 0.08, 0.04, W * 0.84),
    mats.batteryGlow
  );
  batteryFill.position.set(0, gc - 0.015, 0);
  group.add(batteryFill);

  return { batteryFill, batteryFullLength: batLen - 0.08, batteryBaseX: -(batLen - 0.08) / 2 };
}

function buildTruck(group: THREE.Group, spec: Vehicle3DSpec, mats: SharedMaterials) {
  const L = spec.length;
  const W = spec.width;
  const hL = L / 2;
  const gc = spec.groundClearance;
  const isSemi = spec.archetype === 'semi_truck';
  const axleX = (L * spec.wheelbaseRatio) / 2;

  // Heavy chassis frame rail
  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(L * 0.94, 0.16, W * 0.78),
    mats.cladding
  );
  chassis.position.set(0, gc + 0.08, 0);
  chassis.castShadow = true;
  group.add(chassis);

  // Cab-over front cabin
  const cabLen = isSemi ? L * 0.42 : L * 0.28;
  const cabH = spec.bodyHeight + spec.roofHeight * (isSemi ? 0.92 : 0.70);
  const cabX = hL - cabLen / 2;

  const cabProfile: [number, number][] = [
    [hL - cabLen, gc + 0.12],
    [hL, gc + 0.12],
    [hL, gc + cabH - 0.24],
    [hL - 0.14, gc + cabH],
    [hL - cabLen, gc + cabH],
  ];
  const cabGeo = createExtrudedProfile(cabProfile, W, 0.04, 0.045);
  const cab = new THREE.Mesh(cabGeo, mats.paint);
  cab.castShadow = true;
  group.add(cab);

  // Tall aero roof fairing for semi-truck
  if (isSemi) {
    const fairing = createExtrudedProfile(
      [
        [hL - cabLen, gc + cabH],
        [hL - 0.34, gc + cabH],
        [hL - cabLen, gc + cabH + 0.36],
      ],
      W * 0.94,
      0.02,
      0.03
    );
    const fairingMesh = new THREE.Mesh(fairing, mats.paint);
    fairingMesh.castShadow = true;
    group.add(fairingMesh);
  }

  // Windshield glass
  const ws = new THREE.Mesh(
    new THREE.BoxGeometry(0.055, cabH * 0.42, W * 0.86),
    mats.glass
  );
  ws.position.set(hL + 0.005, gc + cabH * 0.68, 0);
  group.add(ws);

  // Side cab windows
  const sw = new THREE.Mesh(
    new THREE.BoxGeometry(cabLen * 0.56, cabH * 0.34, W + 0.015),
    mats.glass
  );
  sw.position.set(cabX + 0.05, gc + cabH * 0.68, 0);
  group.add(sw);

  if (isSemi) {
    // Fifth-wheel coupling + dual rear drive axles
    const fifth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.32, 0.10, 16),
      mats.darkAlloy
    );
    fifth.position.set(-hL * 0.48, gc + 0.22, 0);
    group.add(fifth);

    // Side aero battery skirts
    for (const side of [-1, 1]) {
      const skirt = new THREE.Mesh(
        new THREE.BoxGeometry(L * 0.36, 0.30, 0.08),
        mats.paint
      );
      skirt.position.set(-0.08, gc + 0.18, side * (W * 0.46));
      group.add(skirt);
    }

    // Twin rear drive axles
    for (const rx of [-axleX + 0.08, -axleX - 0.56]) {
      for (const side of [-1, 1]) {
        const w = createWheel(spec.wheelRadius, spec.wheelWidth, mats, spec.aeroWheels);
        w.position.set(rx, spec.wheelRadius, side * (W / 2 - spec.wheelWidth * 0.15));
        group.add(w);
      }
    }
    for (const side of [-1, 1]) {
      const fw = createWheel(spec.wheelRadius, spec.wheelWidth, mats, spec.aeroWheels);
      fw.position.set(axleX, spec.wheelRadius, side * (W / 2 - spec.wheelWidth * 0.15));
      group.add(fw);
    }
  } else {
    // Cargo box body
    const boxLen = L - cabLen - 0.12;
    const boxH = spec.bodyHeight + spec.roofHeight * 0.85;
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(boxLen, boxH, W * 1.02),
      mats.accent
    );
    box.position.set(-hL + boxLen / 2, gc + 0.18 + boxH / 2, 0);
    box.castShadow = true;
    box.receiveShadow = true;
    group.add(box);

    // Standard two axles
    for (const ax of [-axleX, axleX]) {
      for (const side of [-1, 1]) {
        const w = createWheel(spec.wheelRadius, spec.wheelWidth, mats, false);
        w.position.set(ax, spec.wheelRadius, side * (W / 2 - spec.wheelWidth * 0.18));
        group.add(w);
      }
    }
  }

  addCarLights(group, spec, hL, -hL, gc + 0.36, mats);

  const batLen = L * 0.38;
  const batHousing = new THREE.Mesh(
    new THREE.BoxGeometry(batLen, 0.10, W * 0.80),
    mats.batteryHousing
  );
  batHousing.position.set(0, gc + 0.02, 0);
  group.add(batHousing);

  const batteryFill = new THREE.Mesh(
    new THREE.BoxGeometry(batLen - 0.06, 0.055, W * 0.88),
    mats.batteryGlow
  );
  batteryFill.position.set(0, gc + 0.02, 0);
  group.add(batteryFill);

  return { batteryFill, batteryFullLength: batLen - 0.06, batteryBaseX: -(batLen - 0.06) / 2 };
}

export function buildVehicleModel(
  vehicleId: string,
  initialSocPct: number,
  initialAccentHex: string
): BuiltVehicleModel {
  const spec = getVehicle3DSpec(vehicleId);
  const group = new THREE.Group();

  const mats: SharedMaterials = {
    paint: new THREE.MeshPhysicalMaterial({
      color: spec.paint,
      metalness: spec.metalness,
      roughness: spec.roughness,
      clearcoat: spec.clearcoat,
      clearcoatRoughness: 0.08,
    }),
    roof: new THREE.MeshPhysicalMaterial({
      color: spec.twoToneRoof ?? spec.paint,
      metalness: spec.twoToneRoof ? 0.55 : spec.metalness,
      roughness: spec.twoToneRoof ? 0.18 : spec.roughness,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    }),
    accent: new THREE.MeshStandardMaterial({
      color: spec.accent ?? '#D8DEE8',
      metalness: 0.55,
      roughness: 0.28,
    }),
    cladding: new THREE.MeshStandardMaterial({
      color: '#171A21',
      metalness: 0.1,
      roughness: 0.82,
    }),
    glass: new THREE.MeshPhysicalMaterial({
      color: '#0E1520',
      metalness: 0.2,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      transparent: true,
      opacity: 0.86,
    }),
    rubber: new THREE.MeshStandardMaterial({
      color: '#121418',
      metalness: 0.05,
      roughness: 0.88,
    }),
    alloy: new THREE.MeshStandardMaterial({
      color: '#C7CFD9',
      metalness: 0.92,
      roughness: 0.22,
    }),
    darkAlloy: new THREE.MeshStandardMaterial({
      color: '#2B313C',
      metalness: 0.85,
      roughness: 0.30,
    }),
    headlight: new THREE.MeshStandardMaterial({
      color: '#F5F7FA',
      emissive: '#EBF4FF',
      emissiveIntensity: 1.8,
      roughness: 0.15,
    }),
    taillight: new THREE.MeshStandardMaterial({
      color: '#F43F5E',
      emissive: '#F43F5E',
      emissiveIntensity: 1.6,
      roughness: 0.2,
    }),
    batteryHousing: new THREE.MeshStandardMaterial({
      color: '#0D1015',
      metalness: 0.4,
      roughness: 0.6,
    }),
    batteryGlow: new THREE.MeshStandardMaterial({
      color: initialAccentHex,
      emissive: initialAccentHex,
      emissiveIntensity: 1.45,
      roughness: 0.2,
    }),
    floorRing: new THREE.MeshBasicMaterial({
      color: initialAccentHex,
      transparent: true,
      opacity: 0.45,
    }),
  };

function buildCybertruck(group: THREE.Group, spec: Vehicle3DSpec, mats: SharedMaterials) {
  const L = spec.length;
  const W = spec.width;
  const hL = L / 2;
  const gc = spec.groundClearance;
  const axleX = (L * spec.wheelbaseRatio) / 2;
  const wr = spec.wheelRadius;
  const ww = spec.wheelWidth;

  // Iconic sharp-edged stainless-steel wedge exoskeleton profile (zero bevel rounding!)
  const noseX = hL;
  const hoodTopX = hL - 0.88;
  const apexX = 0.26;
  const apexY = gc + 1.12;
  const tailX = -hL;
  const noseBotY = gc + 0.16;
  const noseTopY = gc + 0.62;
  const tailBotY = gc + 0.18;
  const tailTopY = gc + 0.78;

  const hullProfile: [number, number][] = [
    [tailX, tailBotY],
    [noseX - 0.04, noseBotY],
    [noseX, noseTopY - 0.08],
    [noseX - 0.02, noseTopY],
    [hoodTopX, gc + 0.82],
    [apexX, apexY],
    [tailX, tailTopY],
  ];
  const hullGeo = createExtrudedProfile(hullProfile, W, 0.012, 0.014);
  const hull = new THREE.Mesh(hullGeo, mats.paint);
  hull.castShadow = true;
  hull.receiveShadow = true;
  group.add(hull);

  // Armored dark matte-black lower rocker bumper & front/rear skid cladding
  const bumper = new THREE.Mesh(
    new THREE.BoxGeometry(L + 0.02, 0.16, W + 0.02),
    mats.cladding
  );
  bumper.position.set(0, gc + 0.14, 0);
  bumper.castShadow = true;
  group.add(bumper);

  // Continuous sloped flush dark-tinted triangular side cabin glass
  const sideGlassShape: [number, number][] = [
    [hoodTopX - 0.06, gc + 0.78],
    [apexX - 0.02, apexY - 0.055],
    [-0.96, gc + 0.86],
    [-0.96, gc + 0.71],
    [hoodTopX - 0.16, gc + 0.66],
  ];
  const glassGeo = createExtrudedProfile(sideGlassShape, W + 0.026, 0.004, 0.006);
  const sideGlass = new THREE.Mesh(glassGeo, mats.glass);
  group.add(sideGlass);

  // Steep raked giant front windshield panel
  const wsLen = Math.hypot(apexX - hoodTopX, apexY - (gc + 0.82));
  const wsAngle = Math.atan2(apexY - (gc + 0.82), hoodTopX - apexX);
  const windshield = new THREE.Mesh(
    new THREE.BoxGeometry(wsLen * 0.94, 0.028, W * 0.88),
    mats.glass
  );
  windshield.position.set((hoodTopX + apexX) / 2, (gc + 0.82 + apexY) / 2 + 0.008, 0);
  windshield.rotation.z = -wsAngle;
  group.add(windshield);

  // Dark matte ribbed Vault Tonneau rear bed cover along the rear slope
  const bedLen = Math.hypot(apexX - tailX, apexY - tailTopY);
  const bedAngle = Math.atan2(apexY - tailTopY, apexX - tailX);
  const tonneau = new THREE.Mesh(
    new THREE.BoxGeometry(bedLen * 0.95, 0.032, W * 0.84),
    mats.cladding
  );
  tonneau.position.set((apexX + tailX) / 2, (apexY + tailTopY) / 2 + 0.012, 0);
  tonneau.rotation.z = bedAngle;
  group.add(tonneau);

  // Black A/B/C divider pillars across side glass
  for (const px of [0.16, -0.44]) {
    const pillar = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.28, W + 0.042),
      mats.cladding
    );
    pillar.position.set(px, gc + 0.84, 0);
    group.add(pillar);
  }

  // Angular polygonal trapezoidal wheel-arch fender flares
  const flareShape = new THREE.Shape();
  flareShape.moveTo(-wr - 0.14, -0.02);
  flareShape.lineTo(-wr - 0.06, wr + 0.10);
  flareShape.lineTo(wr + 0.06, wr + 0.10);
  flareShape.lineTo(wr + 0.14, -0.02);
  flareShape.lineTo(wr + 0.04, -0.02);
  flareShape.lineTo(wr - 0.01, wr + 0.02);
  flareShape.lineTo(-wr + 0.01, wr + 0.02);
  flareShape.lineTo(-wr - 0.04, -0.02);
  flareShape.closePath();
  const flareGeo = new THREE.ExtrudeGeometry(flareShape, {
    depth: 0.07,
    bevelEnabled: false,
  });
  flareGeo.translate(0, 0, -0.035);

  for (const ax of [-axleX, axleX]) {
    for (const side of [-1, 1]) {
      const flare = new THREE.Mesh(flareGeo, mats.cladding);
      flare.position.set(ax, wr, side * (W / 2 + 0.012));
      group.add(flare);
    }
  }

  // Angular triangular side wing mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.16, 0.09, 0.15);
  for (const side of [-1, 1]) {
    const m = new THREE.Mesh(mirrorGeo, mats.cladding);
    m.position.set(hoodTopX - 0.12, gc + 0.72, side * (W * 0.52 + 0.05));
    m.rotation.y = side * -0.25;
    group.add(m);
  }

  // Iconic razor-straight full-width front white LED light bar
  const frontBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.038, W + 0.02),
    mats.headlight
  );
  frontBar.position.set(noseX + 0.005, noseTopY - 0.04, 0);
  group.add(frontBar);

  // Subtle lower bumper LED headlamp strip
  const lowerBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.045, 0.028, W * 0.88),
    mats.headlight
  );
  lowerBar.position.set(noseX + 0.008, gc + 0.28, 0);
  group.add(lowerBar);

  // Iconic razor-straight full-width crimson LED taillight bar
  const rearBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.042, W + 0.02),
    mats.taillight
  );
  rearBar.position.set(tailX - 0.005, tailTopY - 0.06, 0);
  group.add(rearBar);

  // Four massive all-terrain geometric wheels with 7-point Cybertruck aero caps
  const capGeo = new THREE.CylinderGeometry(wr * 0.62, wr * 0.62, ww + 0.026, 7);
  capGeo.rotateX(Math.PI / 2);
  for (const ax of [-axleX, axleX]) {
    for (const side of [-1, 1]) {
      const wheel = createWheel(wr, ww, mats, true);
      const aeroCover = new THREE.Mesh(capGeo, mats.darkAlloy);
      wheel.add(aeroCover);
      wheel.position.set(ax, wr, side * (W / 2 - ww * 0.22));
      group.add(wheel);
    }
  }

  // Underbody skateboard structural battery pack
  const batLen = L * spec.wheelbaseRatio * 0.78;
  const batHousing = new THREE.Mesh(
    new THREE.BoxGeometry(batLen, 0.075, W * 0.74),
    mats.batteryHousing
  );
  batHousing.position.set(0, gc - 0.02, 0);
  group.add(batHousing);

  const glowGeo = new THREE.BoxGeometry(batLen - 0.10, 0.042, W * 0.80);
  const batteryFill = new THREE.Mesh(glowGeo, mats.batteryGlow);
  batteryFill.position.set(0, gc - 0.02, 0);
  group.add(batteryFill);

  return {
    batteryFill,
    batteryFullLength: batLen - 0.10,
    batteryBaseX: -(batLen - 0.10) / 2,
  };
}

  let batInfo: { batteryFill: THREE.Mesh; batteryFullLength: number; batteryBaseX: number };

  if (spec.archetype === 'cybertruck') {
    batInfo = buildCybertruck(group, spec, mats);
  } else if (spec.archetype === 'scooter' || spec.archetype === 'classic_scooter' || spec.archetype === 'sport_bike' || spec.archetype === 'street_bike') {
    batInfo = buildTwoWheeler(group, spec, mats);
  } else if (spec.archetype === 'auto_rickshaw' || spec.archetype === 'cargo_3w') {
    batInfo = buildThreeWheeler(group, spec, mats);
  } else if (spec.archetype === 'coach_bus') {
    batInfo = buildBus(group, spec, mats);
  } else if (spec.archetype === 'mini_truck' || spec.archetype === 'box_truck' || spec.archetype === 'semi_truck') {
    batInfo = buildTruck(group, spec, mats);
  } else {
    batInfo = buildFourWheeler(group, spec, mats);
  }

  // Subtle glowing showroom energy ring flush on floor
  const ringRadius = Math.max(spec.length * 0.56, 1.35);
  const ringGeo = new THREE.RingGeometry(ringRadius, ringRadius + 0.028, 64);
  ringGeo.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(ringGeo, mats.floorRing);
  ring.position.y = 0.008;
  group.add(ring);

  const updateBattery = (socPct: number, accentHex: string) => {
    const frac = Math.max(0.06, Math.min(1, socPct / 100));
    batInfo.batteryFill.scale.x = frac;
    // Keep left-aligned inside pack housing
    batInfo.batteryFill.position.x =
      batInfo.batteryBaseX + (batInfo.batteryFullLength * frac) / 2;
    mats.batteryGlow.color.set(accentHex);
    mats.batteryGlow.emissive.set(accentHex);
    mats.floorRing.color.set(accentHex);
  };

  updateBattery(initialSocPct, initialAccentHex);

  const dispose = () => {
    const seenGeos = new Set<THREE.BufferGeometry>();
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry && !seenGeos.has(obj.geometry)) {
          seenGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
      }
    });
    for (const m of Object.values(mats)) {
      m.dispose();
    }
  };

  return {
    group,
    batteryFillMesh: batInfo.batteryFill,
    batteryFullLength: batInfo.batteryFullLength,
    batteryBaseX: batInfo.batteryBaseX,
    batteryGlowMat: mats.batteryGlow,
    floorRingMat: mats.floorRing,
    updateBattery,
    dispose,
  };
}
