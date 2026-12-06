// ============================================================================
// UPE Fazendinha — configuração do Firebase (GitHub Pages + Firebase, plano Spark)
// ============================================================================
// ESTE É O ÚNICO ARQUIVO QUE VOCÊ PRECISA PREENCHER COM OS DADOS DO SEU
// PROJETO FIREBASE. Nada aqui é uma senha: os valores abaixo são os
// identificadores públicos do app web, copiados do console do Firebase
// (Configurações do projeto > Seus apps > Web).
//
// Como preencher (passo a passo no README.md):
//   1. Crie um projeto no Firebase (plano Spark, gratuito).
//   2. Ative o Realtime Database e o Authentication > Anonymous.
//   3. Em "Seus apps" > Web, copie a configuração e cole nos campos abaixo,
//      substituindo cada "COLE_AQUI_..." pelo valor real.
//   4. Publique o arquivo database.rules.json no Realtime Database.
//   5. No Google Cloud Console, restrinja a chave (apiKey) ao domínio do
//      seu GitHub Pages — ver README.md, seção "Segurança".
//
// NÃO coloque aqui nenhuma senha de equipe, nenhum token e nenhuma chave
// privada. A senha da equipe é definida no primeiro uso, dentro do painel,
// e guardada no banco só como hash (ver app.js).
// ============================================================================

export const FIREBASE_CONFIG = {
  apiKey: "COLE_AQUI_SUA_API_KEY",
  authDomain: "COLE_AQUI_SEU_PROJETO.firebaseapp.com",
  databaseURL: "COLE_AQUI_SUA_DATABASE_URL",
  projectId: "COLE_AQUI_SEU_PROJECT_ID",
  storageBucket: "COLE_AQUI_SEU_PROJETO.appspot.com",
  messagingSenderId: "COLE_AQUI_SEU_SENDER_ID",
  appId: "COLE_AQUI_SEU_APP_ID",
};

// Verdadeiro somente quando todos os campos foram substituídos por valores
// reais. Enquanto for falso, o painel mostra a tela "Configurar o Firebase"
// e não tenta se conectar a nada.
function _isPlaceholder(value) {
  return typeof value !== "string" || value.trim() === "" || value.includes("COLE_AQUI");
}

export const FIREBASE_CONFIGURED = Object.values(FIREBASE_CONFIG).every(
  (value) => !_isPlaceholder(value)
);
