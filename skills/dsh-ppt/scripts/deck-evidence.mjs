/**
 * deck-evidence.mjs —— 权威信源导航、混合资料溯源与 SLOP-13 事实核验引擎（100% 离线、零外部依赖）。
 */

import { stripInlineMarkdown } from './deck-layouts.mjs'
import { resolveTheme } from './deck-themes.mjs'
import { generateVisualBrief } from './deck-infographics.mjs'
import { CURATED_EXEMPLARS, resolveExemplar, matchBestExemplar, getExemplarFewShotSlides } from './deck-exemplars.mjs'
import { cleanStr, measureVisualWidth } from './deck-utils.mjs'

const MAX_EVIDENCE_ITEMS = 60
const CONFIDENCE_SET = new Set(['verified', 'estimated', 'conflicting', 'unverified'])
const CLAIM_TYPE_SET = new Set(['actual', 'forecast', 'policy', 'benchmark'])
const INLINE_REF_RE = /\[([Ee]\d{1,3})\]/g
const VAGUE_SOURCE_RE = /^(?:(?:数据|资料|信息)?来源\s*[:：]\s*|sources?\s*[:：]\s*)?(?:网络(?:整理|搜集|公开资料|资料|收集)?|互联网(?:整理|公开资料|资料)?|公开资料(?:整理)?|网上(?:资料|整理)?|综合整理|内部估算|估算|整理自网络|public\s+internet|online\s+sources?|web\s+search|various\s+sources?|internet|google|baidu|ai\s+generated?)[。.\s]*$/i
const QUANT_LAYOUTS = new Set(['kpi', 'chart', 'chart-split', 'waterfall', 'marimekko', 'tam', 'dumbbell', 'heatmap', 'treemap', 'gauge', 'table', 'sankey', 'radar', 'quadrant', 'pricing', 'map'])
const LOCAL_SOURCE_RE = /\.(?:xlsx|xls|csv|tsv|docx|doc|pdf|png|jpe?g|webp|pptx?)(?:\s|$|[）)》」】])/i
const LOCAL_SOURCE_LABEL_RE = /(?:^|[\s（(])(?:工作表|本地|内部资料|内部报表|原始台账|Sheet\s*["'])/i

// ---------------------------------------------------------------------------
// 8 大领域权威信源知识库与噪声黑名单
// ---------------------------------------------------------------------------

const dom = (id, nameZh, nameEn, keywords, t1, t2, tier1LabelsZh, tier1LabelsEn) => [
  id, { id, nameZh, nameEn, keywords, tier1Domains: t1.split(' '), tier2Domains: t2.split(' '), tier1LabelsZh, tier1LabelsEn },
]

export const AUTHORITATIVE_DOMAINS = Object.freeze(Object.fromEntries([
  dom('gov-macro', '宏观政务与政策规划', 'Government, Policy & Macro Statistics',
    /政策|规划|政务|宏观|GDP|十四五|十五五|监管|部委|财政|央行|统计局|国办|低空经济|基础设施|乡村振兴|城镇化|白皮书|regulation|policy|macro|gdp|ministry|government|public sector|fiscal/i,
    'gov.cn stats.gov.cn miit.gov.cn ndrc.gov.cn pbc.gov.cn mof.gov.cn worldbank.org imf.org oecd.org',
    'caixin.com reuters.com ft.com economist.com mckinsey.com',
    '国家统计局、国务院/工信部/发改委/央行公报、IMF、世界银行、OECD',
    'National Bureau of Statistics, Ministries/Central Banks, IMF, World Bank, OECD'),
  dom('finance-filings', '金融财报与资本市场', 'Finance, Earnings & Capital Markets',
    /财报|年报|季报|营收|毛利|净利|估值|IPO|融资|并购|债券|基金|银行|券商|保险|ARR|EBITDA|earnings|10-k|10-q|annual report|valuation|revenue|margin|banking|fintech|capital market|sec|hkex/i,
    'sec.gov hkexnews.hk cninfo.com.cn sse.com.cn szse.cn pbc.gov.cn bis.org federalreserve.gov imf.org',
    'bloomberg.com reuters.com ft.com wsj.com spglobal.com caixin.com mckinsey.com pwc.com deloitte.com',
    'SEC EDGAR、港交所披露易、巨潮资讯/沪深交易所年报、央行/BIS/IMF',
    'SEC EDGAR, HKEXnews, CNINFO/Exchange Filings, BIS, Federal Reserve, IMF'),
  dom('ai-tech', 'AI、云计算与硬科技', 'AI, Cloud, SaaS & Deep Tech',
    /AI|大模型|LLM|Agent|智能体|算力|芯片|半导体|云计算|SaaS|软件|架构|数据库|安全|量子|机器人|自动驾驶|人工智能|artificial intelligence|cloud|semiconductor|chip|gpu|robotics|cybersecurity|software|devtools/i,
    'caict.ac.cn miit.gov.cn nist.gov arxiv.org ieee.org acm.org nature.com sec.gov',
    'gartner.com idc.com forrester.com mckinsey.com semi.org yolegroup.com canalys.com counterpointresearch.com',
    '中国信通院（CAICT）、工信部、NIST、IEEE/ACM/arXiv、头部厂商财报与官方技术报告',
    'NIST, IEEE/ACM/arXiv, CAICT, Listed Tech 10-K Filings, Gartner/IDC/SEMI'),
  dom('medical-clinical', '医疗健康与临床医药', 'Healthcare, Clinical & Life Sciences',
    /医疗|医药|临床|患者|医院|新药|生物|基因|肿瘤|疫苗|慢病|医保|器械|FDA|NMPA|clinical|medical|pharma|biotech|patient|hospital|drug|oncology|genome|healthcare|who/i,
    'who.int pubmed.ncbi.nlm.nih.gov nih.gov fda.gov nhc.gov.cn nmpa.gov.cn nejm.org thelancet.com nature.com bmj.com',
    'iqvia.com mckinsey.com deloitte.com reuters.com statnews.com',
    'WHO、PubMed/NIH、NEJM/Lancet/BMJ、国家卫健委/NMPA、FDA 官方评审文件',
    'WHO, PubMed/NIH, FDA, NEJM, The Lancet, BMJ, National Health Commissions'),
  dom('energy-climate', '新能源、双碳与汽车制造', 'Energy, EV, Battery & Climate',
    /新能源|电池|固态|锂电|光伏|风电|储能|氢能|碳中和|双碳|ESG|电动车|汽车|智驾|eVTOL|能源|电力|energy|battery|ev|solar|wind|storage|climate|carbon|esg|grid|automotive|mobility/i,
    'iea.org irena.org nea.gov.cn miit.gov.cn energy.gov ipcc.ch unep.org',
    'cpcaauto.com caam.org.cn trendforce.com bnef.com woodmac.com spglobal.com reuters.com',
    '国际能源署（IEA）、IRENA、国家能源局、工信部、IPCC、中汽协/乘联会',
    'IEA, IRENA, DOE, IPCC, National Energy Administrations, BNEF/TrendForce'),
  dom('academic-science', '学术科研与工程基准', 'Academic Research & Peer-Reviewed Science',
    /论文|实验|答辩|基准|算法|模型训练|消融|综述|研究|科学|物理|化学|材料|定理|paper|thesis|defense|benchmark|ablation|survey|peer-reviewed|experiment|research|science|university/i,
    'nature.com science.org arxiv.org ieee.org acm.org springer.com sciencedirect.com pnas.org pubmed.ncbi.nlm.nih.gov',
    'mit.edu stanford.edu edu.cn iso.org',
    'Nature、Science、IEEE、ACM、arXiv、Springer/Elsevier 顶刊与高校实验室',
    'Nature, Science, IEEE, ACM, arXiv, Springer, ScienceDirect, Top University Labs'),
  dom('consumer-retail', '消费零售、品牌与电商', 'Consumer, Retail, Brand & E-Commerce',
    /消费|零售|电商|品牌|出海|渠道|GMV|复购|客单价|快消|餐饮|文旅|社媒|营销|retail|consumer|ecommerce|brand|gmv|omnichannel|fmcg|marketing|dtc/i,
    'stats.gov.cn mofcom.gov.cn census.gov sec.gov hkexnews.hk cninfo.com.cn',
    'nielseniq.com kantar.com euromonitor.com mckinsey.com bain.com bcg.com statista.com questmobile.com.cn',
    '国家统计局/商务部社零数据、美国普查局、龙头零售上市财报、尼尔森/凯度/欧睿',
    'Census/Commerce Retail Data, Listed Retailer Filings, NielsenIQ, Kantar, Euromonitor'),
  dom('general-business', '商业战略与行业研究', 'Enterprise Strategy & Industry Benchmarks', /.*/,
    'stats.gov.cn gov.cn sec.gov hkexnews.hk cninfo.com.cn worldbank.org oecd.org imf.org',
    'mckinsey.com bcg.com bain.com gartner.com idc.com pwc.com deloitte.com reuters.com ft.com caixin.com',
    '政府统计公报、上市公司年报、IMF/世界银行/OECD、麦肯锡/BCG/Gartner/IDC',
    'Official Statistics, Listed Filings, IMF/World Bank/OECD, McKinsey/BCG/Gartner/IDC'),
]))

export const NOISE_DOMAINS = Object.freeze(
  'baijiahao.baidu.com sohu.com 163.com sina.com.cn zhihu.com csdn.net toutiao.com mp.weixin.qq.com medium.com reddit.com quora.com jianshu.com bilibili.com douyin.com xiaohongshu.com weibo.com xueqiu.com tieba.baidu.com blogspot.com wordpress.com 36kr.com huxiu.com tmtpost.com cyzone.cn eastmoney.com'.split(' '),
)

const ALL_TIER1_DOMAINS = [...new Set([
  ...Object.values(AUTHORITATIVE_DOMAINS).flatMap((d) => d.tier1Domains),
  'gov', 'gov.cn', 'edu', 'edu.cn', 'ac.uk', 'ac.cn', 'europa.eu', 'un.org', 'iso.org', 'wto.org', 'ecb.europa.eu', 'cdc.gov', 'ema.europa.eu', 'csrc.gov.cn', 'cbirc.gov.cn', 'samr.gov.cn',
])]
const ALL_TIER2_DOMAINS = [...new Set([
  ...Object.values(AUTHORITATIVE_DOMAINS).flatMap((d) => d.tier2Domains),
  'ey.com', 'kpmg.com', 'moodys.com', 'fitchratings.com', 'pitchbook.com', 'cbinsights.com', 'iresearch.cn', 'gg-lb.com', 'gaogong123.com',
])]

const TIER1_PUBLISHER_RE = /(?:国家统计局|国务院|工信部|发改委|人民银行|央行|财政部|商务部|卫健委|药监局|能源局|证监会|交易所|信通院|CAICT|SEC|EDGAR|HKEX|港交所|巨潮|年报|季报|10-K|10-Q|财报|WHO|IEA|IRENA|IMF|World\s*Bank|世界银行|OECD|IPCC|NIST|FDA|NMPA|EMA|ISO|Nature|Science|NEJM|Lancet|BMJ|IEEE|ACM|PubMed|NIH|arXiv)/i
const TIER2_PUBLISHER_RE = /(?:Gartner|IDC|Forrester|McKinsey|麦肯锡|BCG|波士顿咨询|Bain|贝恩|PwC|普华永道|Deloitte|德勤|EY|安永|KPMG|毕马威|Bloomberg|彭博|Reuters|路透|Financial\s*Times|FT|WSJ|Economist|财新|Caixin|TrendForce|集邦|GGII|高工|艾瑞|iResearch|QuestMobile|Canalys|Counterpoint|Nielsen|尼尔森|Kantar|凯度|Euromonitor|欧睿|Statista|SEMI|Yole|中汽协|乘联会|CPCA|BNEF|S&P\s*Global)/i
const TIER3_PUBLISHER_RE = /(?:百家号|知乎|小红书|抖音|头条|公众号|自媒体|博客|论坛|贴吧|CSDN|搜狐|网易号|新浪博客|行业博客|Industry\s*Blog|Medium|Reddit|Quora|匿名)/i

const cleanText = (v, maxLen = 240) => cleanStr(v, maxLen)
const estimateTextWidth = (text) => measureVisualWidth(stripInlineMarkdown(String(text ?? '')))

function trimCellByWidth(text, maxWidth = 22.5) {
  const s = cleanText(text, 160)
  if (!s || estimateTextWidth(s) <= maxWidth) return s
  let out = '', w = 0, cutIdx = s.length
  const limit = Math.max(4, maxWidth - 1.1)
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i], cw = /[^\x00-\xff]/.test(ch) ? 1 : 0.55
    if (w + cw > limit) { cutIdx = i; break }
    out += ch; w += cw
  }
  if (cutIdx < s.length && /[A-Za-z0-9]/.test(s[cutIdx]) && /[A-Za-z0-9._-]$/.test(out)) {
    const backed = out.replace(/[A-Za-z0-9._-]+$/, '')
    if (estimateTextWidth(backed) >= 5) out = backed
  }
  out = out.replace(/[\s,，、；;：:(\[（【《「『&.-]+$/, '').replace(/[《（(「『【][^》）)」』】]*$/, '').replace(/[\s,，、；;：:&-]+$/, '')
  return (out || s.slice(0, 6)) + '…'
}

function sanitizeHttpUrl(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  try {
    const parsed = new URL(s)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('dsh-ppt：evidence.url 仅支持 http:// 或 https:// 链接：' + s)
    return parsed.toString()
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('dsh-ppt：')) throw err
    throw new Error('dsh-ppt：evidence.url 格式无效：' + s)
  }
}

const extractHost = (url) => { try { return url ? new URL(url).hostname.toLowerCase().replace(/^www\./, '') : '' } catch { return '' } }
const hostMatchesDomain = (host, domain) => { const d = String(domain || '').toLowerCase().replace(/^www\./, '').trim(); return Boolean(host && d && (host === d || host.endsWith('.' + d))) }

function normalizeOriginToken(raw) {
  const s = cleanText(raw, 32).toLowerCase()
  if (['local-file', 'local', 'internal', 'file'].includes(s)) return 'local-file'
  if (['web-research', 'web', 'external', 'research', 'online'].includes(s)) return 'web-research'
  return ''
}

function normalizeTierToken(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 3) return raw
  const m = /^t?([123])$/i.exec(String(raw).trim())
  if (m) return Number(m[1])
  throw new Error(`dsh-ppt：evidence.tier 仅支持 1 / 2 / 3（或 T1 / T2 / T3）：${raw}`)
}

export function detectResearchDomain(topic, context = '') {
  const hay = `${topic || ''} ${context || ''}`.trim()
  for (const id of ['medical-clinical', 'energy-climate', 'finance-filings', 'ai-tech', 'academic-science', 'consumer-retail', 'gov-macro']) {
    if (AUTHORITATIVE_DOMAINS[id].keywords.test(hay)) return AUTHORITATIVE_DOMAINS[id]
  }
  return AUTHORITATIVE_DOMAINS['general-business']
}

export function classifySourceAuthority(input = {}, options = {}) {
  const source = cleanText(input.source, 160), url = typeof input.url === 'string' ? input.url.trim() : '', host = extractHost(url)
  const normList = (arr) => (Array.isArray(arr) ? arr : []).map((s) => String(s).toLowerCase().trim()).filter(Boolean)
  const preferred = normList(options.preferredSources), blocked = normList(options.blockedDomains)

  let origin = normalizeOriginToken(input.origin)
  if (!origin) origin = url ? 'web-research' : (LOCAL_SOURCE_RE.test(source) || LOCAL_SOURCE_LABEL_RE.test(source)) ? 'local-file' : ''

  let urlTier, isBlockedDomain = false, matchedDomain = ''
  if (host) {
    const match = (list) => list.find((d) => hostMatchesDomain(host, d))
    const hitBlocked = match(blocked), hitPref = !hitBlocked && preferred.find((d) => d.includes('.') && hostMatchesDomain(host, d))
    const hitNoise = !hitBlocked && !hitPref && match(NOISE_DOMAINS)
    const hitT1 = !hitBlocked && !hitPref && !hitNoise && match(ALL_TIER1_DOMAINS)
    const hitT2 = !hitBlocked && !hitPref && !hitNoise && !hitT1 && match(ALL_TIER2_DOMAINS)
    if (hitBlocked) { urlTier = 3; isBlockedDomain = true; matchedDomain = hitBlocked }
    else if (hitPref) { urlTier = 1; matchedDomain = hitPref }
    else if (hitNoise) { urlTier = 3; matchedDomain = hitNoise }
    else if (hitT1) { urlTier = 1; matchedDomain = hitT1 }
    else if (hitT2) { urlTier = 2; matchedDomain = hitT2 }
  }

  let sourceTier
  if (source) {
    if (preferred.some((p) => !p.includes('.') && source.toLowerCase().includes(p))) sourceTier = 1
    else if (TIER1_PUBLISHER_RE.test(source)) sourceTier = 1
    else if (TIER2_PUBLISHER_RE.test(source)) sourceTier = 2
    else if (TIER3_PUBLISHER_RE.test(source)) sourceTier = 3
  }

  const isSecondaryRelay = Boolean(origin !== 'local-file' && urlTier === 3 && (sourceTier === 1 || sourceTier === 2))
  const inferredTier = origin === 'local-file' ? 1 : (isBlockedDomain || urlTier === 3) ? 3 : (urlTier ?? sourceTier)
  const explicitTier = input.tier !== undefined ? normalizeTierToken(input.tier) : undefined
  return {
    origin: origin || undefined,
    tier: isBlockedDomain ? 3 : (explicitTier ?? inferredTier),
    urlTier, sourceTier, isSecondaryRelay, isBlockedDomain,
    matchedDomain: matchedDomain || host || undefined,
  }
}

export function buildAuthoritativeQueryPack(options = {}) {
  const topic = cleanText(options.topic ?? options.title, 140)
  const langEn = String(options.lang || 'zh').toLowerCase() === 'en'
  const domain = options.domain && AUTHORITATIVE_DOMAINS[options.domain] ? AUTHORITATIVE_DOMAINS[options.domain] : detectResearchDomain(topic, options.context || '')
  const pickDoms = (arr) => (Array.isArray(arr) ? arr : []).map((s) => String(s).toLowerCase().trim()).filter((s) => s.includes('.'))
  const t1List = [...new Set([...pickDoms(options.preferredSources), ...domain.tier1Domains])].slice(0, 6)
  const t2List = [...new Set(domain.tier2Domains)].slice(0, 5)
  const excludeList = [...new Set([...pickDoms(options.blockedDomains), ...(langEn ? ['medium.com', 'reddit.com', 'quora.com'] : ['baijiahao.baidu.com', 'sohu.com', 'zhihu.com', '163.com'])])].slice(0, 5)

  const t1Site = t1List.slice(0, 4).map((d) => `site:${d}`).join(' OR ')
  const t2Site = t2List.slice(0, 4).map((d) => `site:${d}`).join(' OR ')
  const excl = excludeList.map((d) => `-site:${d}`).join(' ')
  const yr = new Date().getFullYear(), yrs = `${yr - 1} ${yr}`, qTopic = langEn ? `"${topic}"` : topic

  const rounds = langEn ? [
    { round: 1, tierTarget: 'Tier 1 (Official / Regulatory / Listed Filings)', goal: 'Primary Official & Authoritative Baseline', queries: [`${qTopic} (${t1Site}) ${yrs}`, `${qTopic} filetype:pdf (report OR whitepaper OR statistics) ${yrs} ${excl}`], requirement: `Anchor headline market size, policy milestones, exact year & geographic scope in Tier 1 sources (${domain.tier1LabelsEn}).` },
    { round: 2, tierTarget: 'Tier 1–2 (Analyst Benchmarks & Peer Filings)', goal: 'Competitive Landscape & Quantitative Benchmarks', queries: [`${qTopic} (${t2Site}) benchmark OR "market share" ${yrs}`, `${qTopic} "annual report" OR "10-K" OR case study efficiency cost ${yrs} ${excl}`], requirement: 'Verify peer metrics under identical units & geographic scope; never rely on a media relay URL without tracing the original report.' },
    { round: 3, tierTarget: 'Tier 1–2 (Independent Risks & Forecast Range)', goal: 'Latest Milestones, Bottlenecks & Counter-Evidence', queries: [`${qTopic} bottleneck OR risk OR limitation OR forecast ${yr} ${yr + 1} ${excl}`, `${qTopic} (${t1Site}) roadmap OR compliance OR outlook ${yr}`], requirement: 'Tag forward projections with claimType:"forecast" and record conflicting estimates as ranges; downgrade unsourced dimensions to qualitative diagrams.' },
  ] : [
    { round: 1, tierTarget: 'Tier 1（官方部委 / 统计公报 / 上市财报 / 顶刊）', goal: '一手官方与权威基线数据（市场/政策/年报）', queries: [`${qTopic} (${t1Site}) ${yrs}`, `${qTopic} filetype:pdf (白皮书 OR 年报 OR 统计公报) ${yrs} ${excl}`], requirement: `核心规模、增速与关键口径须直击 Tier 1 一手源（${domain.tier1LabelsZh}），记清年份与地域口径，拒收百家号/搜狐等二手软文。` },
    { round: 2, tierTarget: 'Tier 1–2（权威研报机构 / 同业上市财报）', goal: '行业标杆对比与量化实绩（竞品/成本/提效）', queries: [`${qTopic} (${t2Site}) 市场份额 OR 对比 OR 基准 ${yrs}`, `${qTopic} 上市公司年报 OR 招股书 成本 提效 实测 ${yrs} ${excl}`], requirement: '收集同单位、同地域口径竞品基准；若发现媒体转引某机构报告，须继续顺藤摸瓜核对原官网链接或标明转引。' },
    { round: 3, tierTarget: 'Tier 1–2（最新进展 / 政策风险 / 预测区间）', goal: '最新进展、落地瓶颈与反方风险（避免一边倒）', queries: [`${qTopic} 痛点 OR 瓶颈 OR 风险 OR 预测 ${yr} ${yr + 1} ${excl}`, `${qTopic} (${t1Site}) 路线图 OR 政策 OR 标准 ${yr}`], requirement: '预测性数字须标记 claimType:"forecast" 并在画面注明“预计/E”；多机构口径分歧须如实展示区间；无确凿数字一律改定性图示。' },
  ]
  return { domain: { id: domain.id, name: langEn ? domain.nameEn : domain.nameZh, tier1Domains: t1List, tier2Domains: t2List, excludedDomains: excludeList, tier1Summary: langEn ? domain.tier1LabelsEn : domain.tier1LabelsZh }, rounds }
}

export function normalizeEvidenceLedger(rawEvidence, options = {}) {
  if (rawEvidence === undefined || rawEvidence === null) return []
  if (!Array.isArray(rawEvidence)) throw new Error('dsh-ppt：evidence 必须是证据条目数组')
  if (rawEvidence.length > MAX_EVIDENCE_ITEMS) throw new Error(`dsh-ppt：evidence 最多支持 ${MAX_EVIDENCE_ITEMS} 条证据`)
  const seen = new Set(), out = []
  for (let i = 0; i < rawEvidence.length; i += 1) {
    const item = rawEvidence[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`dsh-ppt：evidence[${i}] 必须是对象`)
    const rawId = cleanText(item.id || `E${i + 1}`, 24).toUpperCase()
    if (!/^[A-Z][A-Z0-9_-]{0,23}$/.test(rawId)) throw new Error(`dsh-ppt：evidence[${i}].id 无效（请使用如 E1、E2 格式）：${rawId}`)
    if (seen.has(rawId)) throw new Error(`dsh-ppt：evidence 存在重复编号 ${rawId}`)
    seen.add(rawId)

    const rawOriginToken = normalizeOriginToken(item.origin)
    if (item.origin !== undefined && item.origin !== null && item.origin !== '' && !rawOriginToken && (item.source || item.publisher)) {
      throw new Error(`dsh-ppt：evidence ${rawId} 的 origin 仅支持 local-file / web-research`)
    }
    const claim = cleanText(item.claim ?? item.fact ?? item.summary, 320)
    const source = cleanText(item.source ?? item.publisher ?? (rawOriginToken ? '' : item.origin), 160)
    if (!claim) throw new Error(`dsh-ppt：evidence ${rawId} 缺少事实描述 claim`)
    if (!source) throw new Error(`dsh-ppt：evidence ${rawId} 缺少一手出处 source`)
    const date = cleanText(item.date ?? item.year ?? item.period, 40), scope = cleanText(item.scope ?? item.region, 80)
    const url = item.url ? sanitizeHttpUrl(item.url) : ''
    const rawConf = cleanText(item.confidence || 'verified', 24).toLowerCase()
    if (!CONFIDENCE_SET.has(rawConf)) throw new Error(`dsh-ppt：evidence ${rawId} 的 confidence 仅支持 verified / estimated / conflicting / unverified`)
    const explicitTier = normalizeTierToken(item.tier)
    const rawClaimType = cleanText(item.claimType ?? item.kind, 24).toLowerCase()
    if (rawClaimType && !CLAIM_TYPE_SET.has(rawClaimType)) throw new Error(`dsh-ppt：evidence ${rawId} 的 claimType 仅支持 actual / forecast / policy / benchmark`)
    const note = cleanText(item.note ?? item.caveat, 240)
    const auth = classifySourceAuthority({ source, url, origin: rawOriginToken || undefined, tier: explicitTier }, options)
    const finalOrigin = rawOriginToken || auth.origin
    const finalTier = explicitTier ?? (auth.tier !== undefined && (finalOrigin === 'web-research' || auth.isBlockedDomain) ? auth.tier : undefined)

    out.push({
      id: rawId, claim, source,
      ...(date ? { date } : {}), ...(scope ? { scope } : {}), ...(url ? { url } : {}),
      confidence: rawConf,
      ...(finalOrigin ? { origin: finalOrigin } : {}), ...(finalTier !== undefined ? { tier: finalTier } : {}),
      ...(rawClaimType ? { claimType: rawClaimType } : {}), ...(note ? { note } : {}),
    })
  }
  return out
}

export function mergeHybridEvidence(localEvidence = [], externalEvidence = [], options = {}) {
  const localNorm = normalizeEvidenceLedger(localEvidence.map((e) => ({ ...e, origin: e.origin || 'local-file' })), options)
  const usedIds = new Set(localNorm.map((e) => e.id))
  let maxNum = 0
  for (const id of usedIds) { const m = /^E(\d+)$/.exec(id); if (m) maxNum = Math.max(maxNum, Number(m[1])) }
  const remappedIds = {}, extCounts = new Map()
  const extPrepared = (Array.isArray(externalEvidence) ? externalEvidence : []).map((item) => {
    const origId = cleanText(item?.id || '', 24).toUpperCase()
    const count = origId ? (extCounts.get(origId) || 0) + 1 : 0
    if (origId) extCounts.set(origId, count)
    let nextId = origId
    if (!nextId || usedIds.has(nextId)) {
      do { maxNum += 1; nextId = `E${maxNum}` } while (usedIds.has(nextId))
    } else {
      const m = /^E(\d+)$/.exec(nextId); if (m) maxNum = Math.max(maxNum, Number(m[1]))
    }
    usedIds.add(nextId)
    if (origId && origId !== nextId) {
      const key = count === 1 && !Object.hasOwn(remappedIds, origId) ? origId : `${origId}#${count}`
      remappedIds[key] = nextId
    }
    return { ...item, id: nextId, origin: item?.origin || 'web-research' }
  })
  const extNorm = normalizeEvidenceLedger(extPrepared, options)
  return { evidence: [...localNorm, ...extNorm], localCount: localNorm.length, externalCount: extNorm.length, remappedIds, nextEvidenceId: `E${maxNum + 1}` }
}

export function extractSlideEvidenceRefs(slide) {
  if (!slide || typeof slide !== 'object') return []
  const refs = [], seen = new Set()
  const add = (id) => { const n = String(id ?? '').trim().toUpperCase(); if (n && !seen.has(n)) { seen.add(n); refs.push(n) } }
  const scan = (val) => { if (typeof val === 'string' && val.includes('[')) for (const m of val.matchAll(INLINE_REF_RE)) add(m[1]) }
  if (Array.isArray(slide.evidenceIds)) slide.evidenceIds.forEach(add)
  ;[slide.title, slide.subtitle, slide.takeaway, slide.source, slide.text, slide.chart?.caption].forEach(scan)
  if (Array.isArray(slide.bullets)) slide.bullets.forEach(scan)
  if (Array.isArray(slide.items)) {
    for (const it of slide.items) {
      if (!it || typeof it !== 'object') continue
      ;[it.tag, it.title, it.value, it.delta, it.text].forEach(scan)
      if (Array.isArray(it.bullets)) it.bullets.forEach(scan)
    }
  }
  if (Array.isArray(slide.rows)) for (const row of slide.rows) if (Array.isArray(row)) row.forEach(scan)
  return refs
}

const originShortTag = (e, en) => e.origin === 'local-file' ? (en ? 'Internal' : '内部')
  : e.origin === 'web-research' ? (en ? `Ext${e.tier ? '·T' + e.tier : ''}` : `外源${e.tier ? 'T' + e.tier : ''}`) : ''

function formatCompactEvidenceSource(entries, langEn) {
  const hasMixed = entries.some((e) => e.origin === 'local-file') && entries.some((e) => e.origin === 'web-research')
  const parts = entries.slice(0, 2).map((e) => {
    const bits = [...(e.date ? [e.date] : []), ...((hasMixed || e.tier) && originShortTag(e, langEn) ? [originShortTag(e, langEn)] : [])]
    return `${trimCellByWidth(e.source, 15)}${bits.length ? ` (${bits.join('·')})` : ''} [${e.id}]`
  })
  return parts.join(langEn ? '; ' : '；') + (entries.length > 2 ? (langEn ? ` +${entries.length - 2} more` : ` 等 ${entries.length} 项`) : '')
}

function compareEvidenceId(a, b) {
  const ma = /^([A-Z]+)(\d+)$/.exec(String(a?.id || '')), mb = /^([A-Z]+)(\d+)$/.exec(String(b?.id || ''))
  return ma && mb && ma[1] === mb[1] ? Number(ma[2]) - Number(mb[2]) : String(a?.id || '').localeCompare(String(b?.id || ''))
}

const CONF_ZH = { verified: '已核验', estimated: '口径估算', conflicting: '存在口径差异', unverified: '待核实' }
const CONF_EN = { verified: 'Verified', estimated: 'Estimated', conflicting: 'Conflicting', unverified: 'Unverified' }
const confidenceLabel = (conf, en) => (en ? CONF_EN[conf] : CONF_ZH[conf]) || conf

function formatNotesProvenanceBlock(entries, langEn) {
  const lines = entries.map((e) => {
    const claimKind = e.claimType === 'forecast' ? (langEn ? 'Forecast' : '预测口径') : e.claimType === 'policy' ? (langEn ? 'Policy' : '政策口径') : ''
    const meta = [originShortTag(e, langEn), e.source, e.date, e.scope, claimKind, confidenceLabel(e.confidence, langEn)].filter(Boolean).join(' · ')
    return `- [${e.id}] ${e.claim} — ${meta}${e.note ? ` (${e.note})` : ''}${e.url ? ` | ${e.url}` : ''}`
  })
  return `${langEn ? '[Evidence Provenance]' : '[证据溯源]'}\n${lines.join('\n')}`
}

export function applyEvidenceLedgerToSlides(slides, ledger, options = {}) {
  const list = Array.isArray(slides) ? slides : [], items = Array.isArray(ledger) ? ledger : []
  if (list.length === 0 || items.length === 0) return { slides: list, citedIds: [], appendixAdded: false }
  const langEn = String(options.lang || 'zh').toLowerCase() === 'en'
  const byId = new Map(items.map((e) => [e.id, e])), citedOrder = [], citedSet = new Set()
  const marker = langEn ? '[Evidence Provenance]' : '[证据溯源]'

  const enriched = list.map((rawSlide) => {
    if (!rawSlide || typeof rawSlide !== 'object') return rawSlide
    const matched = extractSlideEvidenceRefs(rawSlide).map((id) => byId.get(id)).filter(Boolean)
    if (matched.length === 0) return rawSlide
    for (const e of matched) if (!citedSet.has(e.id)) { citedSet.add(e.id); citedOrder.push(e.id) }
    const next = { ...rawSlide }, existingSource = String(next.source ?? '').trim(), existingNotes = String(next.notes ?? '').trim()
    if (!existingSource || VAGUE_SOURCE_RE.test(existingSource)) next.source = formatCompactEvidenceSource(matched, langEn)
    if (!existingNotes.includes(marker)) {
      const provBlock = formatNotesProvenanceBlock(matched, langEn)
      next.notes = existingNotes ? `${existingNotes}\n\n${provBlock}` : provBlock
    }
    return next
  })

  let appendixAdded = false
  if (options.evidenceAppendix === true) {
    const appendixEntries = [...(citedOrder.length > 0 ? citedOrder.map((id) => byId.get(id)).filter(Boolean) : items)].sort(compareEvidenceId)
    const maxRows = 6, localCount = appendixEntries.filter((e) => e.origin === 'local-file').length, externalCount = appendixEntries.filter((e) => e.origin === 'web-research').length
    const isHybrid = localCount > 0 && externalCount > 0
    const shortStatus = (e) => isHybrid
      ? (e.origin === 'local-file' ? (langEn ? 'Internal' : '内部资料') : (langEn ? `Ext·${e.tier ? 'T' + e.tier : 'OK'}` : `外源·${e.tier ? 'T' + e.tier : 'OK'}`))
      : langEn ? confidenceLabel(e.confidence, true) : ({ verified: '已核验', estimated: '口径估算', conflicting: '口径差异', unverified: '待核实' }[e.confidence] || e.confidence)

    const rows = [
      langEn ? ['ID', 'Key Verified Fact', 'Primary Source & Year', isHybrid ? 'Origin' : 'Status'] : ['编号', '核心核验事实', '一手出处与年份', isHybrid ? '来源类别' : '核验状态'],
      ...appendixEntries.slice(0, maxRows).map((e) => {
        const datePart = e.date ? ` (${e.date})` : ''
        return [trimCellByWidth(e.id, 6), trimCellByWidth(e.claim, 21.5), `${trimCellByWidth(e.source, Math.max(10, 22.5 - estimateTextWidth(datePart)))}${datePart}`, trimCellByWidth(shortStatus(e), 6.4)]
      }),
    ]
    const verifiedCount = appendixEntries.filter((e) => e.confidence === 'verified').length
    const allVerified = verifiedCount === appendixEntries.length, shownCount = Math.min(maxRows, appendixEntries.length)
    const appendixTitle = isHybrid
      ? (langEn ? `Hybrid Evidence Ledger: ${localCount} Internal + ${externalCount} External Sources` : `全篇双轨溯源清单：内部资料 ${localCount} 项 × 权威外源 ${externalCount} 项`)
      : langEn ? (allVerified ? `All ${appendixEntries.length} Core Claims Verified Against Primary Sources` : `Evidence Ledger: ${verifiedCount}/${appendixEntries.length} Core Claims Verified`)
        : (allVerified ? `全篇 ${appendixEntries.length} 项核心论据均已完成一手出处核验` : `全篇 ${appendixEntries.length} 项核心论据溯源清单（已核验 ${verifiedCount} 项）`)

    const appendixSlide = {
      layout: 'table', tableStyle: 'booktabs', kicker: langEn ? 'APPENDIX · SOURCES' : '附录 · 事实溯源', title: appendixTitle, rows,
      takeaway: langEn
        ? `${shownCount < appendixEntries.length ? `Showing ${shownCount} of ${appendixEntries.length}` : `All ${appendixEntries.length}`} ledger entries carry provenance metadata; full claims and URLs are preserved in speaker notes and handout.`
        : `${shownCount < appendixEntries.length ? `表内列出 ${shownCount}/${appendixEntries.length} 条` : `共列出全部 ${appendixEntries.length} 条`}核心证据，完整原文链接、口径说明与备注已同步保存在演讲备注与讲义中。`,
      notes: formatNotesProvenanceBlock(appendixEntries, langEn),
    }
    const lastIdx = enriched.length - 1
    if (lastIdx >= 0 && enriched[lastIdx]?.layout === 'closing') enriched.splice(lastIdx, 0, appendixSlide)
    else enriched.push(appendixSlide)
    appendixAdded = true
  }
  return { slides: enriched, citedIds: citedOrder, appendixAdded }
}

function countNumericClaimTokens(slide) {
  const parts = [
    slide?.title,
    ...(Array.isArray(slide?.bullets) ? slide.bullets : []),
    ...(Array.isArray(slide?.items) ? slide.items.flatMap((it) => [it?.value, it?.delta, it?.before, it?.after, it?.text, it?.body, ...(Array.isArray(it?.bullets) ? it.bullets : [])]) : []),
    ...(Array.isArray(slide?.rows) ? slide.rows.slice(1).flat() : []),
  ]
  const text = parts.filter((v) => v !== undefined && v !== null).map((v) => stripInlineMarkdown(String(v))).join(' ')
  return (text.match(/\d+(?:\.\d+)?\s*(?:%|％|亿|万|M|B|GWh|GW|TB|ms|倍|x|元|美元|\$|¥)/gi) || []).length
}

const slideHasNumericClaims = (slide) => Boolean(slide?.chart?.series?.length) || countNumericClaimTokens(slide) > 0

function isEvidenceAppendixSlide(slide, byId) {
  if (!slide || slide.layout !== 'table') return false
  if (/附录\s*·\s*事实溯源|APPENDIX\s*·\s*SOURCES/i.test(String(slide.kicker || ''))) return true
  return Array.isArray(slide.rows) && slide.rows.length > 1 && byId.size > 0 && slide.rows.slice(1).every((r) => Array.isArray(r) && byId.has(String(r[0] ?? '').trim().toUpperCase()))
}

function visibleSlideContext(slide, includeSource = true) {
  const authorNotes = String(slide?.notes || '').split(/\[(?:证据溯源|Evidence Provenance)\]/)[0] || ''
  const itemText = Array.isArray(slide?.items) ? slide.items.flatMap((it) => [it?.tag, it?.title, it?.value, it?.delta, it?.text]).filter(Boolean).join(' ') : ''
  const bulletText = Array.isArray(slide?.bullets) ? slide.bullets.join(' ') : ''
  return `${slide?.title || ''} ${slide?.subtitle || ''} ${slide?.takeaway || ''} ${includeSource ? (slide?.source || '') : ''} ${itemText} ${bulletText} ${authorNotes}`
}

export function auditEvidenceAndSourcing(manifest) {
  const issues = [], slides = Array.isArray(manifest?.slides) ? manifest.slides : []
  if (slides.length === 0) return issues
  const ledger = Array.isArray(manifest?.evidence) ? manifest.evidence : [], hasLedger = ledger.length > 0
  const byId = new Map(ledger.map((e) => [String(e?.id ?? '').toUpperCase(), e]))
  const authOpts = { preferredSources: manifest?.brandKit?.preferredSources, blockedDomains: manifest?.brandKit?.blockedDomains }
  const currentYear = new Date().getFullYear()
  const push = (i, code, message, suggestion) => issues.push({ slide: i + 1, slideId: slides[i]?.id, severity: 'warning', code, message, suggestion })

  slides.forEach((slide, i) => {
    if (!slide || typeof slide !== 'object') return
    const lay = slide.layout || 'bullets', isFraming = ['cover', 'section', 'closing', 'agenda', 'quote'].includes(lay)
    const rawSource = String(slide.source ?? '').trim()
    if (rawSource && VAGUE_SOURCE_RE.test(rawSource)) {
      push(i, 'vague-placeholder-source', `来源标注「${rawSource}」属于空洞占位词，无法追溯真实发布方与年份（SLOP-13）`, '请替换为具体机构、报告名与年份（如「IEA Global EV Outlook 2025」），或标注为「内部口径估算」')
    }

    const refs = extractSlideEvidenceRefs(slide)
    if (refs.length > 0) {
      const missing = refs.filter((id) => !byId.has(id))
      if (missing.length > 0) push(i, 'dangling-evidence-ref', `页面引用了证据账本中不存在的编号 ${missing.join('、')}（SLOP-13）`, '请在 evidence[] 中补齐对应核验条目与原始出处，或移除悬空引用编号')

      const matched = refs.map((id) => byId.get(id)).filter(Boolean)
      const bodyContext = visibleSlideContext(slide, false)
      const caveatContext = rawSource ? `${bodyContext} ${rawSource}` : bodyContext

      const risky = matched.filter((e) => e.confidence === 'unverified' || e.confidence === 'conflicting')
      if (risky.length > 0 && !/待核实|未核实|冲突|差异|区间|口径|估算|约\s*\d|caveat|conflict|unverified|range|estimate|approx/i.test(caveatContext)) {
        push(i, 'unverified-evidence-claim', `页面引用了标记为 ${risky.map((e) => `${e.id}(${e.confidence})`).join('、')} 的证据，但未在页面中说明口径差异或待核实状态（SLOP-13）`, '请先完成双源交叉核验，或在页面 takeaway / subtitle / 正文中明确标注数据区间与核验口径')
      }

      const relayEntries = [], lowAuthEntries = [], unmarkedForecasts = [], missingDateEntries = [], staleEntries = []
      for (const e of matched) {
        const auth = classifySourceAuthority(e, authOpts)
        if (auth.isSecondaryRelay) {
          if (!/转引|转述|媒体|via\b|cited\s+by|secondary|relay/i.test(`${e.source} ${e.note || ''} ${caveatContext}`)) relayEntries.push(`${e.id}(${auth.matchedDomain || 'T3'})`)
        } else if ((auth.tier === 3 || auth.isBlockedDomain) && e.confidence === 'verified') {
          const hasCaveat = /估算|参考|媒体|二手|转引|待核实|仅供参考|estimate|media|secondary|blog|approx/i.test(`${e.note || ''} ${caveatContext}`)
          if (!hasCaveat || auth.isBlockedDomain) lowAuthEntries.push(`${e.id}(${auth.matchedDomain || 'Tier 3'})`)
        }
        // Exclude auto-injected slide.source footer when verifying forecast qualifiers on visible slide copy (CAUGHT_BUG #5)
        if (e.claimType === 'forecast' && !/预计|预测|展望|估算|预期|\b20\d{2}\s*E\b|forecast|projected|projection|outlook|est\.|estimated/i.test(bodyContext)) {
          unmarkedForecasts.push(e.id)
        }
        if (auth.origin === 'web-research' && e.confidence === 'verified' && !e.date) {
          missingDateEntries.push(e.id)
        } else if (auth.origin === 'web-research' && e.date && (e.claimType === 'benchmark' || QUANT_LAYOUTS.has(lay))) {
          const ym = /\b(19\d{2}|20\d{2})\b/.exec(e.date), year = ym ? Number(ym[1]) : NaN
          if (Number.isFinite(year) && year <= currentYear - 4 && !/历史|演变|历程|基线|回溯|十年|history|historical|evolution|since\s+\d{4}|baseline/i.test(`${caveatContext} ${e.note || ''}`)) {
            staleEntries.push(`${e.id}(${year})`)
          }
        }
      }
      if (relayEntries.length) push(i, 'secondary-relay-source', `证据 ${relayEntries.join('、')} 声称权威机构但链接指向自媒体/资讯站二手转引（SLOP-13）`, '请顺藤摸瓜核对原始机构官网/PDF 报告链接，或在 source/note 中明确注明「媒体转引」')
      if (lowAuthEntries.length) push(i, 'low-authority-source', `证据 ${lowAuthEntries.join('、')} 属于 Tier 3 自媒体/论坛/屏蔽站点，却以已核验定论呈现（SLOP-13）`, '请替换为 Tier 1/2 政府公报、上市财报、顶刊或权威研报，或改为 estimated 并在画面说明口径')
      if (unmarkedForecasts.length) push(i, 'unmarked-forecast-claim', `证据 ${unmarkedForecasts.join('、')} 属于预测口径（forecast），但画面文案未标注「预计 / 预测 / E」（SLOP-13）`, '请在标题、指标或 takeaway 中明确区分预测值与历史实绩（如标注「2028E 预计」）')
      if (missingDateEntries.length) push(i, 'missing-external-date', `外部权威证据 ${missingDateEntries.join('、')} 缺少发布年份/统计周期 date（SLOP-13）`, '请在 evidence[].date 中补齐准确年份或季度（如 "2026-Q1" / "2025"）以确保时效可追溯')
      if (staleEntries.length) push(i, 'stale-evidence-date', `外部基准证据 ${staleEntries.join('、')} 距今已超过 3 年，可能存在数据时效过期（SLOP-13）`, `请优先检索 ${currentYear - 1}–${currentYear} 最新年度数据，或在页面中注明为历史基线对比`)
    }

    const isQuant = (QUANT_LAYOUTS.has(lay) && slideHasNumericClaims(slide)) || (['cards', 'bullets', 'comparison'].includes(lay) && countNumericClaimTokens(slide) >= 2)
    if (hasLedger && !isFraming && !isEvidenceAppendixSlide(slide, byId) && isQuant) {
      if (!(refs.length > 0 || (rawSource.length > 0 && !VAGUE_SOURCE_RE.test(rawSource))) && !manifest?.dataModel) {
        push(i, 'unsourced-research-numbers', `${lay} 量化数据页未绑定任何已核验证据 [E#] 且缺少有效 source 出处（SLOP-13）`, '请从 evidence[] 绑定对应证据编号（如 evidenceIds: ["E1"]）或填写具体出处与口径；若无确凿数据请改用定性版式')
      }
    }
  })
  return issues
}

export function renderEvidenceHandoutSection(manifest, language) {
  const ledger = Array.isArray(manifest?.evidence) ? manifest.evidence : []
  if (ledger.length === 0) return ''
  const en = (language || manifest?.language || 'zh') === 'en', hasOT = ledger.some((e) => e.origin || e.tier)
  const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()
  const lines = [
    '', `## ${en ? 'Verified Evidence Ledger & Fact-Check Sources' : '事实核验与证据账本（Evidence Ledger）'}`, '',
    hasOT
      ? (en ? '| ID | Origin / Tier | Verified Claim | Source | Period / Scope | Confidence | URL |' : '| 编号 | 来源级别 | 核验事实与数据 | 一手出处 | 时间 / 口径 | 核验状态 | 原文链接 |')
      : (en ? '| ID | Verified Claim | Source | Period / Scope | Confidence | URL |' : '| 编号 | 核验事实与数据 | 一手出处 | 时间 / 口径 | 核验状态 | 原文链接 |'),
    hasOT ? '| --- | --- | --- | --- | --- | --- | --- |' : '| --- | --- | --- | --- | --- | --- |',
  ]
  for (const e of ledger) {
    const ps = [e.date, e.scope].filter(Boolean).join(' · ') || '—', link = e.url ? `[link](${e.url})` : '—'
    const cols = [esc(e.id), ...(hasOT ? [esc(originShortTag(e, en) || (e.tier ? `T${e.tier}` : '—'))] : []), esc(e.claim), esc(e.source), esc(ps), esc(confidenceLabel(e.confidence, en)), link]
    lines.push(`| ${cols.join(' | ')} |`)
  }
  return lines.join('\n') + '\n'
}

export function buildHybridEnrichmentPlan(options = {}) {
  const topic = cleanText(options.topic ?? options.title ?? 'Business Report', 140), instructions = cleanText(options.instructions || '', 400)
  const langEn = String(options.lang || 'zh').toLowerCase() === 'en', la = options.localAssets || {}
  const localEvidence = Array.isArray(options.localEvidence) ? options.localEvidence : []
  const sheets = Array.isArray(la.excelSheets) ? la.excelSheets : [], docs = Array.isArray(la.docSections) ? la.docSections : [], photos = Array.isArray(la.photos) ? la.photos : []
  const localText = [topic, instructions, ...sheets.map((s) => `${s.sheetName || ''} ${(s.headers || []).join(' ')}`), ...docs.map((d) => `${d.heading || ''} ${(d.summaryBullets || []).join(' ')}`)].join(' ')
  const queryPack = buildAuthoritativeQueryPack({ topic, context: localText, lang: langEn ? 'en' : 'zh', preferredSources: options.preferredSources, blockedDomains: options.blockedDomains })

  const localCoverage = {
    internalFinancialOrOpsData: sheets.length > 0 || /营收|收入|毛利|成本|预算|财报|ARR|revenue|cost|margin|budget|kpi/i.test(localText),
    internalRoadmap: sheets.some((s) => s.recommendedChartKind === 'gantt') || /排期|路线图|里程碑|Q[1-4]|roadmap|timeline|milestone/i.test(localText),
    internalPhotos: photos.length, internalDocSections: docs.length, internalSheets: sheets.length, localEvidenceCount: localEvidence.length,
  }
  const missingPillars = []
  if (!/TAM|SAM|SOM|市场规模|渗透率|CAGR|market size|penetration/i.test(localText)) missingPillars.push({ pillar: 'macro-market-tam', priority: 'high', title: langEn ? 'Authoritative Industry TAM / CAGR Baseline' : '权威行业市场规模与增速基线（宏观对标）', targetTier: 'Tier 1–2', recommendedLayout: 'tam / chart-split', query: queryPack.rounds[0].queries[0] })
  if (!/竞品|对手|友商|市场份额|competitor|peer|benchmark|market share/i.test(localText)) missingPillars.push({ pillar: 'peer-benchmark', priority: 'high', title: langEn ? 'Listed Peer & Competitive Benchmark' : '头部竞品财报与同口径行业基准对比', targetTier: 'Tier 1–2', recommendedLayout: 'harvey / dumbbell / comparison', query: queryPack.rounds[1].queries[0] })
  if (!/政策|法规|标准|合规|监管|policy|regulation|standard|compliance/i.test(localText)) missingPillars.push({ pillar: 'policy-standards', priority: 'medium', title: langEn ? 'Official Policy, Standards & Compliance Catalysts' : '官方政策文件、行业标准与合规催化节点', targetTier: 'Tier 1', recommendedLayout: 'process[timeline] / callout', query: queryPack.rounds[0].queries[1] })
  missingPillars.push({ pillar: 'risk-counter-evidence', priority: 'medium', title: langEn ? 'Independent Bottlenecks, Risks & Consensus Range' : '独立第三方瓶颈分析、风险与预测区间', targetTier: 'Tier 1–2', recommendedLayout: 'comparison[issue-action] / matrix', query: queryPack.rounds[2].queries[0] })

  let maxNum = 0
  for (const e of localEvidence) { const m = /^E(\d+)$/i.exec(String(e?.id || '')); if (m) maxNum = Math.max(maxNum, Number(m[1])) }
  const nextEvidenceId = `E${maxNum + 1}`
  const lines = langEn ? [
    `### Hybrid Enrichment Plan (${queryPack.domain.name})`,
    `- **Local Assets Indexed**: ${sheets.length} Excel/CSV sheet(s), ${docs.length} Word/PDF section(s), ${photos.length} photo(s) → \`E1..E${localEvidence.length}\` (\`origin: "local-file"\`).`,
    `- **Next External Evidence ID**: Start authoritative web evidence from **\`${nextEvidenceId}\`** (\`origin: "web-research"\`, \`tier: 1 | 2\`).`,
    `- **Authoritative Domains**: ${queryPack.domain.tier1Summary}`,
    `- **Suggested External Queries**:`,
    ...missingPillars.map((p, idx) => `  ${idx + 1}. **${p.title}** (${p.targetTier}): \`${p.query}\``),
  ] : [
    `### 混合资料权威外源补充计划（领域：${queryPack.domain.name}）`,
    `- **本地资料已编目**：${sheets.length} 张数据表、${docs.length} 组文档章节、${photos.length} 张照片 → 已绑定 \`E1..E${localEvidence.length}\`（\`origin: "local-file"\`）。`,
    `- **外部权威顺延编号**：搜索核验后的外部权威数据请从 **\`${nextEvidenceId}\`** 开始编号（\`origin: "web-research"\`, \`tier: 1 | 2\`），零冲突双轨溯源。`,
    `- **推荐一手权威源**：${queryPack.domain.tier1Summary}`,
    `- **优先补齐的外部权威检索式**：`,
    ...missingPillars.map((p, idx) => `  ${idx + 1}. **${p.title}**（${p.targetTier}）：\`${p.query}\``),
  ]
  return {
    mode: 'hybrid-enrichment', domain: queryPack.domain, localCoverage, missingPillars, recommendedQueries: queryPack.rounds, nextEvidenceId,
    mergeContract: langEn
      ? `Pass local slides/files plus external verified evidence[] (starting at ${nextEvidenceId}, origin:"web-research", tier:1|2) into ppt_create or ppt_from_office({ evidence: [...] }).`
      : `将核验后的外部权威 evidence[]（从 ${nextEvidenceId} 起编，标注 origin:"web-research" 与 tier:1|2）直接传入 ppt_create 或 ppt_from_office({ evidence: [...] })，即可与本地资料无缝双轨融合。`,
    planMarkdown: lines.join('\n'),
  }
}

export function buildResearchPlan(options = {}) {
  const topic = cleanText(options.topic ?? options.title, 160)
  if (!topic) throw new Error('dsh-ppt：buildResearchPlan 需要提供选题 topic')
  const langEn = String(options.lang || 'zh').toLowerCase() === 'en', wsEx = options.workspaceExemplars || {}
  const explicitId = cleanText(options.exemplarId || options.exemplar, 64)
  const exemplar = (explicitId && explicitId.toLowerCase() !== 'auto' ? resolveExemplar(explicitId, wsEx) : null)
    || matchBestExemplar({ title: topic, content: String(options.context || options.audience || ''), persona: options.persona || '' }, wsEx)
    || CURATED_EXEMPLARS['mckinsey-strategy']

  const evidence = normalizeEvidenceLedger(options.evidence || [], { preferredSources: options.preferredSources, blockedDomains: options.blockedDomains })
  const countConf = (c) => evidence.filter((e) => e.confidence === c).length
  const verified = countConf('verified'), estimated = countConf('estimated'), conflicting = countConf('conflicting'), unverified = countConf('unverified')
  const queryPack = buildAuthoritativeQueryPack({ topic, context: `${options.context || ''} ${options.audience || ''} ${options.persona || ''}`, lang: langEn ? 'en' : 'zh', preferredSources: options.preferredSources, blockedDomains: options.blockedDomains })
  const researchRounds = queryPack.rounds, resolvedThemeObj = resolveTheme(exemplar.theme || 'consulting')

  let evCursor = 0
  const gaps = [], visualBriefs = []
  const validSlots = (Array.isArray(exemplar.slots) ? exemplar.slots : []).filter((s) => s && typeof s === 'object')
  const storyboard = validSlots.map((slot) => {
    const needsQuant = QUANT_LAYOUTS.has(slot.layout) || ['table', 'sankey', 'map'].includes(slot.layout), assigned = []
    if (needsQuant && evCursor < evidence.length) {
      assigned.push(evidence[evCursor++].id)
      if (slot.layout === 'kpi' && evCursor < evidence.length) assigned.push(evidence[evCursor++].id)
    }
    const gap = needsQuant && assigned.length === 0
      ? (langEn ? `Needs verified primary data for [${slot.layout}]; search first or downgrade to qualitative cards/comparison.` : `本页 [${slot.layout}] 尚缺已核验量化证据，请先检索补充或降级为定性卡片/对比页，严禁编造数字`)
      : ''
    if (gap) gaps.push({ slide: slot.index, role: slot.role, layout: slot.layout, gap })
    const visualBrief = ['cover', 'image', 'image-left', 'image-right'].includes(slot.layout)
      ? generateVisualBrief({ layout: slot.layout, variant: slot.variant || '', title: slot.layout === 'cover' ? topic : `${topic} — ${slot.role}` }, resolvedThemeObj, langEn ? 'en' : 'zh')
      : undefined
    if (visualBrief) visualBriefs.push({ slide: slot.index, role: slot.role, layout: slot.layout, ...visualBrief })
    return {
      slide: slot.index, role: slot.role, layout: slot.variant ? `${slot.layout}[${slot.variant}]` : slot.layout,
      needsQuantitativeEvidence: needsQuant, boundEvidenceIds: assigned,
      titleGuide: langEn ? (slot.exampleTitleEn || slot.fillGuideEn || slot.role) : (slot.exampleTitleZh || slot.fillGuideZh || slot.role),
      fillGuide: langEn ? (slot.fillGuideEn || '') : (slot.fillGuideZh || ''),
      ...(visualBrief ? { visualBrief } : {}), ...(gap ? { gap } : {}),
    }
  })

  const lines = langEn ? [
    `# Research & Storyboard Plan: ${topic}`, '',
    `- **Matched Gold Exemplar**: \`${exemplar.id}\` (${exemplar.enName || exemplar.name}) · Theme: \`${exemplar.theme}\` · Chrome: \`${exemplar.chromeStyle}\``,
    `- **Authoritative Domain Pack**: \`${queryPack.domain.id}\` (${queryPack.domain.name}) · Tier 1 Priorities: ${queryPack.domain.tier1Summary}`,
    `- **Evidence Ledger Status**: ${evidence.length} total (${verified} verified, ${estimated} estimated, ${conflicting} conflicting, ${unverified} unverified) · **Data Gaps**: ${gaps.length} quantitative slot(s)`, '',
    '## 1. 3-Round Retrieval & Authoritative Fact-Check Checklist',
    ...researchRounds.map((r) => `- **Round ${r.round} — ${r.goal}** (${r.tierTarget}): ${r.requirement} (Queries: \`${r.queries.join('` / `')}\`)`), '',
    '## 2. Slide-by-Slide Storyboard Blueprint',
    '| # | Role | Layout | Bound Evidence | Action-Title & Fill Direction |', '| --- | --- | --- | --- | --- |',
    ...storyboard.map((s) => `| ${s.slide} | ${s.role} | \`${s.layout}\` | ${s.boundEvidenceIds.length ? s.boundEvidenceIds.map((id) => `[${id}]`).join(' ') : (s.needsQuantitativeEvidence ? '⚠️ Needs data' : 'Qualitative')} | ${s.titleGuide} |`), '',
    '## 3. Generation Rule',
    `Once confirmed, call \`ppt_create({ title: ${JSON.stringify(topic)}, exemplar: ${JSON.stringify(exemplar.id)}, alignOrder: true, evidence: [...], evidenceAppendix: true, slides: [...] })\`.`,
  ] : [
    `# PPT 调研与分镜策划方案：${topic}`, '',
    `- **匹配标杆范本**：\`${exemplar.id}\`（${exemplar.name}）｜推荐主题 \`${exemplar.theme}\` ｜母版骨架 \`${exemplar.chromeStyle}\``,
    `- **权威信源导航**：\`${queryPack.domain.id}\`（${queryPack.domain.name}）｜Tier 1 首选源：${queryPack.domain.tier1Summary}`,
    `- **证据账本现状**：共 ${evidence.length} 条（已核验 ${verified} · 估算 ${estimated} · 口径差异 ${conflicting} · 待核实 ${unverified}）｜**待补量化缺口**：${gaps.length} 页`, '',
    '## 一、三轮定向检索与交叉核验清单',
    ...researchRounds.map((r) => `- **第 ${r.round} 轮 · ${r.goal}**（${r.tierTarget}）：${r.requirement}（精准检索式：\`${r.queries.join('` / `')}\`）`), '',
    '## 二、逐页分镜策划表（Storyboard）',
    '| 页码 | 叙事角色 | 推荐版式 | 绑定证据 | 结论标题方向与填空要点 |', '| --- | --- | --- | --- | --- |',
    ...storyboard.map((s) => `| P${s.slide} | ${s.role} | \`${s.layout}\` | ${s.boundEvidenceIds.length ? s.boundEvidenceIds.map((id) => `[${id}]`).join(' ') : (s.needsQuantitativeEvidence ? '⚠️ 待补核验数据' : '定性叙事')} | ${s.titleGuide} |`), '',
    '## 三、确认后出稿参数',
    `方案确认并补齐证据账本后，调用 \`ppt_create({ title: ${JSON.stringify(topic)}, exemplar: ${JSON.stringify(exemplar.id)}, alignOrder: true, evidence: [...], evidenceAppendix: true, slides: [...] })\` 生成带完整出处与零告警校验的三件套。`,
  ]

  return {
    ok: true, topic, domain: queryPack.domain,
    exemplar: { id: exemplar.id, name: exemplar.name, enName: exemplar.enName || exemplar.name, theme: exemplar.theme, chromeStyle: exemplar.chromeStyle, slotCount: validSlots.length },
    evidenceAudit: { total: evidence.length, verified, estimated, conflicting, unverified, gapCount: gaps.length, gaps },
    researchRounds, storyboard, visualBriefs,
    fewShotSlides: getExemplarFewShotSlides(exemplar.id, langEn ? 'en' : 'zh'),
    planMarkdown: lines.join('\n'),
  }
}
