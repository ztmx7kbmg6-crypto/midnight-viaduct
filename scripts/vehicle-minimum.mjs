import { mkdir, stat, writeFile } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import {
  KHRDracoMeshCompression,
  KHRMaterialsClearcoat,
  KHRMaterialsUnlit,
  KHRTextureTransform,
  EXTTextureWebP,
} from '@gltf-transform/extensions';
import { draco, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import draco3d from 'draco3dgltf';

const ids = ['458', 'g500', '4runner', 'mustang-scan'];
const outputDirectory = 'public/vehicles/minimum';
await mkdir(outputDirectory, { recursive: true });
await MeshoptSimplifier.ready;

const io = new NodeIO()
  .registerExtensions([
    KHRDracoMeshCompression,
    KHRMaterialsClearcoat,
    KHRMaterialsUnlit,
    KHRTextureTransform,
    EXTTextureWebP,
  ])
  .registerDependencies({
    'draco3d.encoder': await draco3d.createEncoderModule(),
    'draco3d.decoder': await draco3d.createDecoderModule(),
  });

for (const id of ids) {
  const inputPath = `public/vehicles/${id}.glb`;
  const outputPath = `${outputDirectory}/${id}.glb`;
  const document = await io.read(inputPath);
  await document.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: 0.55, error: 0.02 }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 84, effort: 5 }),
    prune(),
    draco({ method: 'edgebreaker', encodeSpeed: 5, decodeSpeed: 5 }),
  );
  const bytes = await io.writeBinary(document);
  await writeFile(outputPath, bytes);
  const originalBytes = (await stat(inputPath)).size;
  let triangles = 0;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      triangles += Math.floor((primitive.getIndices()?.getCount() ?? primitive.getAttribute('POSITION').getCount()) / 3);
    }
  }
  console.log(`${id}: ${(originalBytes / 1048576).toFixed(2)}MB -> ${(bytes.byteLength / 1048576).toFixed(2)}MB, ${triangles.toLocaleString()} triangles`);
}
