import * as T from 'three';

type DetailMaterial=T.MeshStandardMaterial & {userData:Record<string,unknown>};

export function setVehicleDetail(root:T.Object3D,minimum:boolean){
  root.traverse(object=>{
    if(!(object instanceof T.Mesh))return;
    for(const value of Array.isArray(object.material)?object.material:[object.material]){
      if(!(value instanceof T.MeshStandardMaterial))continue;
      const material=value as DetailMaterial;
      material.userData.mvDetailMaps??={
        normalMap:material.normalMap,
        roughnessMap:material.roughnessMap,
        metalnessMap:material.metalnessMap,
        clearcoatNormalMap:material instanceof T.MeshPhysicalMaterial?material.clearcoatNormalMap:null,
      };
      const maps=material.userData.mvDetailMaps as {
        normalMap:T.Texture|null;roughnessMap:T.Texture|null;metalnessMap:T.Texture|null;clearcoatNormalMap:T.Texture|null;
      };
      material.normalMap=minimum?null:maps.normalMap;
      material.roughnessMap=minimum?null:maps.roughnessMap;
      material.metalnessMap=minimum?null:maps.metalnessMap;
      if(material instanceof T.MeshPhysicalMaterial)material.clearcoatNormalMap=minimum?null:maps.clearcoatNormalMap;
      material.needsUpdate=true;
    }
  });
}
