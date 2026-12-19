// Motor da calculadora "CNPJ técnico x empresa no Simples" (regras de 2027).
// Sem dependências externas: usado pela página (navegador) e por testes em Node.
import { PARAMS as BASE, irrf, simples } from './pjclt.js';

export const P27 = {
  salarioMinimo: 1743.0, // 2027, anunciado em 11/12/2026
  tetoInss: 8475.55, // teto de 2026; a portaria de 2027 sai em janeiro
  // Resolução do Senado 61/2026: referência de 10,5% = CBS 10,4% + IBS 0,1% em 2027
  cbs: 0.104,
  ibs: 0.001,
  reducao: { geral: 0, intelectual: 0.3, saude: 0.6 }, // LC 214/2025, arts. 127 e 128
  inssAutonomoPF: 0.2, // serviço prestado a pessoa física
  inssAutonomoPJ: 0.11, // serviço prestado a empresa (retido pela empresa)
  inssProLabore: 0.11,
  cppAnexoIV: 0.2, // INSS patronal fora do DAS no Anexo IV
  nanoLimite: 55000, // metade do limite do MEI de 2027 (R$ 110 mil, LC 238/2026)
  fatorR: 0.28,
  anexoIV: [
    [180000, 0.045, 0],
    [360000, 0.09, 8100],
    [720000, 0.102, 12420],
    [1800000, 0.14, 39780],
    [3600000, 0.22, 183780],
    [4800000, 0.33, 828000],
  ],
  limiteSimples: 4800000,
  dividendos: { limiteMensal: 50000, aliquota: 0.1 }, // Lei 15.270/2025
};

const r2 = (v) => Math.round(v * 100) / 100;
const aliqCheia = () => P27.cbs + P27.ibs;

/** IR mensal do carnê-leão (tabela de 2026 com a redução da Lei 15.270/2025). */
export function irCarneLeao(rendimento, deducoes, dependentes = 0) {
  const base = Math.max(0, rendimento - deducoes - dependentes * BASE.ir.dependente);
  const f = BASE.ir.faixas.find(([lim]) => base <= lim);
  let imposto = Math.max(0, base * f[1] - f[2]);
  if (rendimento <= 5000) imposto -= Math.min(imposto, BASE.ir.reducaoAte5000);
  else if (rendimento <= BASE.ir.limiteReducao) imposto -= Math.min(imposto, Math.max(0, BASE.ir.reducaoA - BASE.ir.reducaoB * rendimento));
  return r2(Math.max(0, imposto));
}

/**
 * Pessoa física com CNPJ técnico (autônomo), valores mensais.
 * i = { faturamento, pctEmpresas (0-1), repasse (bool), tipo, despesas, pctCredito (0-1),
 *       issAnual, contadorPF, dependentes }
 */
export function pessoaFisica(i) {
  const F = i.faturamento;
  // Nanoempreendedor (LC 214/2025, art. 26): receita anual abaixo de metade do limite do MEI fica fora do IBS/CBS.
  const nano = F * 12 < P27.nanoLimite;
  const t = nano ? 0 : aliqCheia() * (1 - (P27.reducao[i.tipo] ?? 0));
  const p = Math.min(1, Math.max(0, i.pctEmpresas ?? 0));
  const deEmpresas = F * p;
  const dePessoas = F - deEmpresas;
  // Com repasse, o IBS/CBS é somado ao preço das empresas (elas recuperam como crédito).
  const baseEmpresas = i.repasse ? deEmpresas : deEmpresas / (1 + t);
  const basePessoas = dePessoas / (1 + t);
  const recebido = i.repasse ? F + deEmpresas * t : F;
  const rendimento = baseEmpresas + basePessoas; // receita sem o tributo
  const debito = rendimento * t;
  const credito = nano ? 0 : (i.despesas || 0) * (i.pctCredito || 0) * aliqCheia();
  const ibsCbs = Math.max(0, debito - credito);
  const iss = (i.issAnual || 0) / 12;
  const aliqInss = P27.inssAutonomoPF * (1 - p) + P27.inssAutonomoPJ * p;
  const baseInss = Math.min(rendimento, P27.tetoInss);
  const inss = baseInss * aliqInss;
  const livroCaixa = (i.despesas || 0) + iss + (i.contadorPF || 0);
  const ir = irCarneLeao(rendimento, livroCaixa + inss, i.dependentes);
  const impostos = ibsCbs + iss + inss + ir;
  const liquido = recebido - impostos - (i.despesas || 0) - (i.contadorPF || 0);
  return {
    regime: 'pf',
    aliquotaIbsCbs: t,
    recebido: r2(recebido),
    ibsCbs: r2(ibsCbs),
    credito: r2(Math.min(credito, debito)),
    iss: r2(iss),
    inss: r2(inss),
    ir,
    das: 0,
    contador: r2(i.contadorPF || 0),
    despesas: r2(i.despesas || 0),
    impostos: r2(impostos),
    liquido: r2(liquido),
    carga: recebido > 0 ? impostos / recebido : 0,
    baseAposentadoria: r2(baseInss),
    nanoempreendedor: nano,
  };
}

function empresaUmAnexo(i, anexo) {
  const F = i.faturamento;
  const rbt12 = F * 12;
  const tabela = anexo === 'IV' ? P27.anexoIV : anexo === 'V' ? BASE.anexoV : BASE.anexoIII;
  const { efetiva } = simples(rbt12, tabela);
  const das = F * efetiva;
  const proLabore = anexo === 'III-R' ? Math.max(P27.salarioMinimo, Math.ceil(F * P27.fatorR)) : P27.salarioMinimo;
  const inssPL = Math.min(proLabore, P27.tetoInss) * P27.inssProLabore;
  const irPL = irrf(proLabore, inssPL, i.dependentes || 0);
  const cpp = anexo === 'IV' ? proLabore * P27.cppAnexoIV : 0;
  const lucro = F - das - proLabore - cpp - (i.despesas || 0) - (i.contadorPJ || 0);
  const irDiv = lucro > P27.dividendos.limiteMensal ? lucro * P27.dividendos.aliquota : 0;
  const impostos = das + inssPL + irPL + cpp + irDiv;
  const liquido = proLabore - inssPL - irPL + lucro - irDiv;
  return {
    regime: 'simples',
    anexo: anexo === 'III-R' ? 'III' : anexo,
    fatorR: anexo === 'III-R',
    aliquotaSimples: efetiva,
    recebido: r2(F),
    das: r2(das),
    proLabore: r2(proLabore),
    inss: r2(inssPL + cpp),
    ir: r2(irPL + irDiv),
    iss: 0,
    ibsCbs: 0,
    contador: r2(i.contadorPJ || 0),
    despesas: r2(i.despesas || 0),
    impostos: r2(impostos),
    liquido: r2(liquido),
    carga: F > 0 ? impostos / F : 0,
    baseAposentadoria: r2(Math.min(proLabore, P27.tetoInss)),
  };
}

/**
 * Empresa no Simples Nacional. i.anexo: 'fatorR' (escolhe III com Fator R ou V), 'III' ou 'IV'.
 */
export function empresaSimples(i) {
  if (i.faturamento * 12 > P27.limiteSimples) return null;
  if (i.anexo === 'IV') return empresaUmAnexo(i, 'IV');
  if (i.anexo === 'III') return empresaUmAnexo(i, 'III');
  const comFatorR = empresaUmAnexo(i, 'III-R');
  const semFatorR = empresaUmAnexo(i, 'V');
  return comFatorR.liquido >= semFatorR.liquido ? comFatorR : semFatorR;
}

/** Menor faturamento mensal a partir do qual a empresa deixa mais dinheiro que a pessoa física. */
export function pontoDeVirada(i) {
  for (let F = 1000; F <= 150000; F += 100) {
    const pj = empresaSimples({ ...i, faturamento: F });
    if (!pj) return null;
    if (pj.liquido > pessoaFisica({ ...i, faturamento: F }).liquido) return F;
  }
  return null;
}

export const FAIXAS = [3000, 5000, 8000, 12000, 20000, 35000];

export function calcular(i) {
  const pf = pessoaFisica(i);
  const pj = empresaSimples(i);
  const diferenca = pj ? r2(pj.liquido - pf.liquido) : null;
  const faixas = FAIXAS.map((F) => {
    const a = pessoaFisica({ ...i, faturamento: F });
    const b = empresaSimples({ ...i, faturamento: F });
    return { faturamento: F, pf: a.liquido, pj: b ? b.liquido : null };
  });
  return { pf, pj, diferenca, virada: pontoDeVirada(i), faixas };
}
