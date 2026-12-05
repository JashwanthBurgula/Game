import * as THREE from 'three';

export function buildProceduralEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(20, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      topColor: { value: new THREE.Color('#1d4ed8') },
      horizonColor: { value: new THREE.Color('#fde68a') },
      groundColor: { value: new THREE.Color('#1e293b') },
      sunDir: { value: new THREE.Vector3(0.55, 0.45, 0.65).normalize() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 groundColor;
      uniform vec3 sunDir;
      varying vec3 vDir;
      void main() {
        float y = vDir.y;
        vec3 col = y > 0.0
          ? mix(horizonColor, topColor, pow(y, 0.55))
          : mix(horizonColor * 0.55, groundColor, pow(-y, 0.45));
        float sun = pow(max(dot(vDir, sunDir), 0.0), 48.0);
        col += vec3(1.0, 0.92, 0.75) * sun * 2.2;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  skyGeo.dispose();
  skyMat.dispose();
  return rt.texture;
}
