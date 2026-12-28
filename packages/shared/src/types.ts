import type { Programa } from "./config";
import type { CATEGORIAS, NATUREZAS, VEICULOS } from "./config";

export type Categoria = keyof typeof CATEGORIAS;
export type NaturezaInfracao = keyof typeof NATUREZAS;
export type TipoVeiculo = keyof typeof VEICULOS;

export type Colaborador = {
  /** Matrícula quando existir; senão, um identificador derivado do nome. */
  id: string;
  matricula: string | null;
  nome: string;
  funcao: string | null;
  base: string | null;
  gerencia: string | null;
  /** Processo(s) em que atua (vários separados por " / "). */
  processo?: string | null;
  /** Nome do gerente responsável (a planilha não traz; é preenchido na Configuração). */
  gerente?: string | null;
  /** ATIVO, FÉRIAS, ... ou "FORA DA BASE" (consta só no histórico; não aparece na busca). */
  situacao?: string | null;
};

export type Alternativa = { id: string; texto: string };

export type Questao = {
  id: string;
  numero: number;
  enunciado: string;
  alternativas: Alternativa[];
  pontos: number;
  /** Id da alternativa correta. NUNCA enviar ao cliente. */
  correta: string;
};

/** Questão como o colaborador a vê (sem gabarito). */
export type QuestaoPublica = Omit<Questao, "correta">;

/** questaoId -> alternativaId */
export type Respostas = Record<string, string>;

export type StatusTeorica = "aprovado" | "reprovado";

export type ResultadoTeorico = {
  acertos: number;
  total: number;
  pontos: number;
  pontosMaximos: number;
  aprovado: boolean;
  status: StatusTeorica;
  /** true quando o tempo acabou antes de o colaborador finalizar (conta só o respondido). */
  tempoEsgotado?: boolean;
};

export type Tentativa = {
  id: string;
  colaboradorId: string;
  categoria: Categoria;
  iniciadaEm: string;
  /** Limite para finalizar (início + duração). */
  expiraEm?: string;
  finalizadaEm?: string;
  respostas?: Respostas;
  resultado?: ResultadoTeorico;
  /** Selfie do colaborador ao fim da prova (comprova que passou pelo treinamento). */
  selfie?: { id: string; url: string; tiradaEm: string; latitude: number | null; longitude: number | null };
};

/* ---------- avaliação prática ---------- */
export type CriterioPratico = { id: string; descricao: string; natureza: NaturezaInfracao };

/** Quantas vezes o critério (infração) ocorreu durante o percurso. */
export type Ocorrencia = { criterioId: string; quantidade: number };

export type AptidaoPratica = "apto" | "inapto";

export type ResultadoPratico = {
  pontos: number;
  eliminatoria: boolean;
  apto: boolean;
  aptidao: AptidaoPratica;
  /** Explicação legível quando inapto. */
  motivos: string[];
};

/** Foto de evidência com carimbo. A hora vem da REDE (servidor), nunca do relógio do aparelho. */
export type Evidencia = {
  id: string;
  /** Caminho da imagem (servido pela API). */
  url: string;
  /** Hora de rede usada no carimbo (ISO). */
  capturadaEm: string;
  /** Hora em que o servidor recebeu a foto (ISO). */
  recebidaEm: string;
  latitude: number | null;
  longitude: number | null;
  /** Precisão do GPS em metros. */
  precisao: number | null;
  instrutor: string;
};

export type AvaliacaoPratica = {
  id: string;
  colaboradorId: string;
  /** Programa de origem (histórico: "Escola do Bom Condutor" ou "De Olho na Condução"). */
  programa?: string;
  tipo: "primeira" | "reteste";
  veiculo: TipoVeiculo | null;
  base: string | null;
  ocorrencias: Ocorrencia[];
  descricao: string;
  evidenciaUrl: string | null;
  /** Fotos tiradas na hora, com carimbo de data/hora (rede) e localização. */
  evidencias?: Evidencia[];
  avaliador: string;
  realizadaEm: string | null;
  resultado: ResultadoPratico;
};

/* ---------- contratos da API ---------- */
export type IniciarTentativaReq = { colaboradorId: string; categoria: Categoria };
export type IniciarTentativaRes = {
  tentativaId: string;
  colaborador: Colaborador;
  categoria: Categoria;
  questoes: QuestaoPublica[];
  /** Horário do servidor ao iniciar e limite da prova (ISO). */
  agora: string;
  expiraEm: string;
};
export type FinalizarTentativaReq = { respostas: Respostas };
export type FinalizarTentativaRes = { resultado: ResultadoTeorico };

/** Linha "achatada" de uma prova teórica finalizada, usada pelo dashboard. */
export type RegistroTeorico = {
  id: string;
  colaboradorId: string;
  nome: string;
  matricula: string | null;
  base: string | null;
  gerencia: string | null;
  /** Coordenador do colaborador (campo "gerente" da base). */
  coordenador?: string | null;
  /** Situação do colaborador na base (ATIVO, FÉRIAS, DESLIGADO...). */
  situacaoColab?: string | null;
  categoria: Categoria;
  pontos: number;
  pontosMaximos: number;
  aprovado: boolean;
  tempoEsgotado: boolean;
  finalizadaEm: string;
  /** Selfie de comprovação do treinamento (se já foi tirada) e quando. */
  selfieUrl?: string | null;
  selfieEm?: string | null;
};
export type DashboardTeoricaRes = { demo: boolean; registros: RegistroTeorico[] };

/** Linha "achatada" de uma avaliação prática, usada pelo dashboard. */
export type RegistroPratico = {
  id: string;
  colaboradorId: string;
  nome: string;
  matricula: string | null;
  base: string | null;
  gerencia: string | null;
  coordenador?: string | null;
  situacaoColab?: string | null;
  tipo: "primeira" | "reteste";
  veiculo: TipoVeiculo | null;
  pontos: number;
  apto: boolean;
  /** "Escola do Bom Condutor" ou "De Olho na Condução" (a prática vale para os dois; a teórica só para a Escola). */
  programa: string;
  /** Infrações cometidas (critério + quantidade). */
  ocorrencias: Ocorrencia[];
  /** Observações do instrutor. */
  descricao: string;
  avaliador: string;
  /** Pode ser nulo nos registros históricos sem data. */
  realizadaEm: string | null;
};
export type DashboardPraticaRes = { demo: boolean; registros: RegistroPratico[] };

/* ---------- Configuração: base de colaboradores ---------- */
export type BaseColaboradoresRes = {
  /** true quando há banco de dados (as alterações ficam guardadas). */
  persistente: boolean;
  /** false em produção sem banco: a tela só consulta. */
  editavel: boolean;
  colaboradores: Colaborador[];
};
/** O que fazer com quem está na base mas não veio na planilha importada. */
export type AusentesAcao = "desligar" | "excluir" | "manter";
export type ImportacaoRes = {
  aplicada: boolean;
  arquivo: { nome: string; linhas: number; validos: number; duplicados: number; ignorados: string[] };
  novos: Colaborador[];
  alterados: { antes: Colaborador; depois: Colaborador; campos: string[] }[];
  ausentes: Colaborador[];
  semMudanca: number;
  /** Alertas de possível duplicidade (mesmo nome em chapas diferentes, ignorando acento). */
  avisos: string[];
};

/* ---------- Mapa de calor: sinistros de trânsito x Escola do Bom Condutor ---------- */
/** Registro de acidente/incidente (planilha de registros de acidente). */
export type Sinistro = {
  id: string;
  /** AAAA-MM-DD */
  data: string;
  hora: string;
  /** Nome como veio na planilha (padronizado: maiúsculo, sem acento). */
  nome: string;
  /** Colaborador da base a que o nome foi ligado (a planilha não traz chapa). */
  colaboradorId: string | null;
  vinculo: "exato" | "aproximado" | "nenhum";
  base: string | null;
  gerencia: string | null;
  cidade: string | null;
  coordenador: string | null;
  prefixo: string | null;
  /** "SINIS. TRÂNSITO", "INCIDENTE", "PRI. SOCORROS", "TÍPICO". Só o de trânsito entra no mapa. */
  tipo: string;
  caracteristica: string | null;
  definicao: string | null;
  envolvidos: string | null;
  gravidade: string | null;
  lesao: string | null;
};
export type ImportacaoSinistrosRes = {
  aplicada: boolean;
  arquivo: { nome: string; linhas: number; validos: number; ignorados: string[] };
  transito: number;
  outros: number;
  novos: number;
  removidos: number;
  vinculados: { exato: number; aproximado: number; nenhum: number };
  aproximados: { nome: string; colaborador: string; chapa: string }[];
  semVinculo: string[];
};
/** Uma linha do mapa: um colaborador, os meses em que passou pela Escola e os meses de sinistro. */
export type LinhaMapaCalor = {
  chave: string;
  colaboradorId: string | null;
  nome: string;
  matricula: string | null;
  base: string | null;
  gerencia: string | null;
  coordenador: string | null;
  situacaoColab: string | null;
  /** "AAAA-MM" -> quantidade de participações (teórica e prática da Escola) no mês. */
  escola: Record<string, number>;
  /** "AAAA-MM" -> sinistros de trânsito no mês. */
  sinistros: Record<string, number>;
  /** Detalhes dos sinistros (para o cartão de detalhes). */
  detalhes: { mes: string; data: string; definicao: string | null; envolvidos: string | null; gravidade: string | null }[];
  vinculo: "exato" | "aproximado" | "nenhum" | null;
};
export type MapaCalorRes = { demo: boolean; linhas: LinhaMapaCalor[]; meses: string[]; totalSinistros: number; semSinistros: boolean };

/* ---------- Insights: eficácia da Escola do Bom Condutor x sinistros de trânsito ---------- */
export type InsightTaxa = {
  sinistros: number;
  /** Colaboradores-mês observados (exposição). */
  pessoasMes: number;
  /** Sinistros por 100 colaboradores por ano. */
  taxaAno: number | null;
};
export type InsightGrupo = {
  grupo: string;
  ativos: number;
  participantes: number;
  /** % dos ativos que já passaram pela Escola. */
  cobertura: number | null;
  sinistros: number;
  /** Sinistros por 100 colaboradores ativos. */
  sinistrosPor100: number | null;
  /** Pessoas com sinistro que ainda não passaram pela Escola. */
  semEscola: number;
  prioridade: "alta" | "media" | "baixa";
};
export type InsightPessoa = {
  nome: string;
  colaboradorId: string | null;
  base: string | null;
  gerencia: string | null;
  coordenador: string | null;
  funcao: string | null;
  situacao: string | null;
  sinistros: number;
  ultimoSinistro: string;
  definicao: string | null;
  /** Escola em "AAAA-MM" (só nos reincidentes). */
  escolaEm?: string;
  /** Datas dos sinistros posteriores à Escola (só nos reincidentes). */
  depois?: string[];
};
export type InsightRecomendacao = { nivel: "alta" | "media" | "info" | "ok"; titulo: string; detalhe: string };
export type InsightsRes = {
  geradoEm: string;
  filtros: { base: string; gerencia: string; coordenador: string };
  opcoes: { bases: string[]; gerencias: string[]; coordenadores: string[] };
  resumo: {
    ativos: number;
    participantes: number;
    participantesAtivos: number;
    cobertura: number | null;
    teorica: { provas: number; aprovadas: number; pctAprovacao: number | null; media: number | null };
    pratica: { avaliacoes: number; aptas: number; pctApto: number | null; pctAptoPrimeira: number | null; retestes: number };
    sinistros: { total: number; pessoas: number; semEscola: number; reincidentes: number; mediaMes: number | null };
    pendencias: { teoricaSemPratica: number; inaptosSemReteste: number };
  };
  eficacia: {
    janela: { inicio: string; fim: string };
    antes: InsightTaxa;
    depois: InsightTaxa;
    mesmoMes: number;
    naoParticipantes: InsightTaxa;
    /** Variação % da taxa depois x antes (negativo = menos sinistros). */
    variacaoPct: number | null;
    confianca: "baixa" | "media" | "alta";
    reincidencia: { comSinistroAntes: number; voltaram: number; pct: number | null };
  };
  serie: { mes: string; sinistros: number; participantes: number; novos: number }[];
  porBase: InsightGrupo[];
  porGerencia: InsightGrupo[];
  porCoordenador: InsightGrupo[];
  prioridade: InsightPessoa[];
  reincidentes: InsightPessoa[];
  causas: {
    classes: { interna: number; externa: number; indefinida: number };
    temas: { tema: string; qtd: number }[];
    definicoes: { rotulo: string; qtd: number }[];
  };
  dificuldades: {
    questoes: { grupo: "carro" | "moto"; numero: number; enunciado: string; pctAcerto: number; provas: number }[];
    infracoes: { descricao: string; natureza: string; avaliacoes: number; pct: number }[];
  };
  recomendacoes: InsightRecomendacao[];
  notas: string[];
};

/** Resumo da última avaliação de um colaborador em um tipo de avaliação. */
export type ResumoAvaliacao = { qtd: number; ultima: string | null; /** aprovado / apto na última */ ok: boolean; pontos: number };
/** Um colaborador e o que ele já fez: teórica (só Escola), prática da Escola e prática do De Olho na Condução. */
export type RegistroCruzamento = {
  colaboradorId: string;
  nome: string;
  matricula: string | null;
  base: string | null;
  gerencia: string | null;
  coordenador?: string | null;
  situacaoColab?: string | null;
  teorica: ResumoAvaliacao | null;
  praticaEscola: ResumoAvaliacao | null;
  praticaOlho: ResumoAvaliacao | null;
  /** Checagem in loco (prática aplicada em campo). */
  praticaChecagem: ResumoAvaliacao | null;
};
export type CruzamentoRes = { demo: boolean; registros: RegistroCruzamento[] };

/** Um registro por colaborador do quadro (inclusive quem ainda não fez nada): serve para saber quem já passou pela Escola e quem falta. */
export type RegistroCobertura = RegistroCruzamento & { funcao: string | null };
export type CoberturaRes = { registros: RegistroCobertura[] };

/* ---------- Excesso de velocidade (aba "Banco" da planilha) ---------- */
export type ExcessoVelocidade = {
  /** Começa com "exc-". */
  id: string;
  data: string;
  /** Nome como veio na planilha (maiúsculo, sem acento). */
  condutor: string;
  colaboradorId: string | null;
  vinculo: "exato" | "aproximado" | "nenhum";
  placa: string | null;
  prefixo: string | null;
  base: string | null;
  velocidade: number | null;
  tempo: string | null;
};
export type ImportacaoExcessosRes = {
  aplicada: boolean;
  arquivo: string;
  /** Linhas de excesso na planilha e registros gerados (um por condutor). */
  eventos: number;
  registros: number;
  compartilhados: number;
  ignorados: string[];
  vinculados: { exato: number; aproximado: number; nenhum: number };
  aproximados: { nome: string; colaborador: string }[];
  semVinculo: string[];
};

/* ---------- Aderência: desvios antes x depois da Escola (só quem passou por ela) ---------- */
/** Um colaborador que já passou pela Escola do Bom Condutor e as datas dos desvios dele. */
export type RegistroAderencia = {
  colaboradorId: string;
  nome: string;
  matricula: string | null;
  base: string | null;
  gerencia: string | null;
  coordenador: string | null;
  situacaoColab: string | null;
  /** AAAA-MM-DD (horário de Brasília) da primeira participação em cada programa; na Escola conta teórica ou prática. */
  marcos: Partial<Record<Programa, string>>;
  /** AAAA-MM-DD de cada sinistro de trânsito ligado ao colaborador. */
  sinistros: string[];
  /** AAAA-MM-DD de cada excesso de velocidade (planilha ainda não importada: vem vazio). */
  excessos: string[];
  /** O que foi cada desvio, para o cartão de detalhes. */
  detalhes: { data: string; tipo: "sinistro" | "excesso"; texto: string }[];
};
export type AderenciaRes = {
  registros: RegistroAderencia[];
  /** Período observado (AAAA-MM-DD). `inicio` = primeiro desvio; `inicioComum` = a partir de quando todas as fontes têm dados. */
  periodo: { inicio: string | null; inicioComum: string | null; fim: string };
  /** Há planilha de sinistros importada. */
  temSinistros: boolean;
  /** Há planilha de excessos de velocidade importada. */
  temExcessos: boolean;
};

/** Questão da prova com gabarito, usada só no detalhamento do painel (área restrita). */
export type QuestaoCatalogo = {
  id: string;
  /** Provas de Carro e Caminhão usam as mesmas questões. */
  grupo: "carro" | "moto";
  numero: number;
  enunciado: string;
  /** Id da alternativa correta. */
  correta: string;
  alternativas: Alternativa[];
};
/** Prova teórica finalizada + as questões erradas: [id da questão, id da alternativa marcada ou null se em branco]. */
export type RegistroTeoricoDetalhe = RegistroTeorico & { erros: [string, string | null][] };
export type DetalheTeoricaRes = { demo: boolean; questoes: QuestaoCatalogo[]; registros: RegistroTeoricoDetalhe[] };

export type CriarAvaliacaoPraticaReq = {
  colaboradorId: string;
  tipo: "primeira" | "reteste";
  /** Prova aplicada (padrão: Escola do Bom Condutor). */
  programa?: string;
  veiculo: TipoVeiculo;
  ocorrencias: Ocorrencia[];
  descricao?: string;
  evidenciaUrl?: string;
  /** Ids das fotos já enviadas por /api/evidencias. */
  evidencias?: string[];
};
export type AvaliacaoPraticaDetalhada = AvaliacaoPratica & { colaborador?: Colaborador };
export type LoginInstrutorReq = { usuario: string; senha: string };
export type LoginInstrutorRes = { token: string; nome: string; papel?: PapelUsuario };

/* ---------- Usuários (credenciais de acesso) ---------- */
/** admin = acesso total; instrutor = registra avaliações práticas; consulta = só vê os relatórios. */
export type PapelUsuario = "admin" | "instrutor" | "consulta";
export type Usuario = {
  id: string;
  /** Nome completo (aparece como avaliador e no menu). */
  nome: string;
  /** Nome usado para entrar (sem diferenciar maiúsculas/acentos). */
  usuario: string;
  papel: PapelUsuario;
  ativo: boolean;
  criadoEm: string;
  ultimoAcesso: string | null;
};
export type UsuariosRes = {
  editavel: boolean;
  usuarios: Usuario[];
  /** Quem entra por credenciais fixas do servidor (não editáveis aqui). */
  fixos: { admin: string | null; instrutorSenhaUnica: boolean };
};
