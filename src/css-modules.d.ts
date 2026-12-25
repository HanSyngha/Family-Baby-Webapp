// CSS 모듈(*.module.css)의 타입. 이게 없으면 `npx tsc --noEmit -p .`가 화면 파일마다 "Cannot find module" 오류를 내서
// 진짜 오류가 묻힌다(relatives·peanut-world는 src/vite-env.d.ts에 같은 선언이 있다).
declare module '*.module.css' {
  const classes: { readonly [key: string]: string };
  export default classes;
}
