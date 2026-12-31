// SPDX-License-Identifier: MIT
'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

/** Every text of the interface: English, Chinese. */
const texts = {
  markets: ['Markets', '市场'], earn: ['Earn', '存款'], account: ['Portfolio', '投资组合'], docs: ['Docs', '文档'], terms: ['Terms', '条款'], privacy: ['Privacy', '隐私'], menu: ['Menu', '菜单'],
  connect: ['Connect wallet', '连接钱包'], disconnect: ['Disconnect', '断开连接'], switchNet: ['Switch network', '切换网络'],
  noWallet: ['No browser wallet found. Install OKX Wallet or another EVM wallet.', '未检测到浏览器钱包。请安装 OKX Wallet 或其他 EVM 钱包。'],
  notLive: ['Preview. Rovelend has no contracts on X Layer yet, so nothing can be supplied or borrowed. Prices are live.', '预览版。Rovelend 尚未在 X Layer 部署合约,目前无法存入或借款。价格为实时数据。'],
  pausedNote: ['The pool is paused. Repaying and withdrawing still work.', '资金池已暂停。仍可还款和提取。'],
  rpcError: ['Chain data could not be loaded. Retrying.', '无法加载链上数据,正在重试。'],
  unaudited: ['Unaudited. Funds are at risk.', '未经审计,资金存在风险。'], risks: ['Details', '详情'],
  eyebrow: ['Post-quantum lending', '后量子借贷'], hero: ['The lending layer for a post-quantum era', '面向后量子时代的借贷层'],
  heroText: ['Lend and borrow USDG on X Layer. Withdrawals and loans are paid out only with your wallet and a second, post-quantum key.', '在 X Layer 上存入和借出 USDG。提取和借款须同时使用您的钱包和第二把后量子密钥。'],
  launch: ['Launch app', '打开应用'], readDocs: ['Read the docs', '阅读文档'],
  s1: ['2 keys', '2 把密钥'], s1t: ['for every withdrawal', '每次提取都需要'], s2t: ['accepted as collateral', '可用作抵押品'], assets: ['assets', '种资产'], s3t: ['highest borrowing limit', '最高借款比例'], s4: ['48 hours', '48 小时'], s4t: ['before a parameter changes', '参数变更前的等待'],
  c1: ['Post-quantum approval', '后量子批准'], c1t: ['Withdrawals and loans need an ML-DSA-65 signature from a key only you hold. X Layer checks it on chain.', '提取和借款需要由您独自持有的密钥给出 ML-DSA-65 签名,并由 X Layer 在链上验证。'],
  c2: ['Separate markets', '相互隔离的市场'], c2t: ['Each collateral has its own loan, its own limits and two independent price sources.', '每种抵押品都有独立的借款、独立的上限和两个独立的价格来源。'],
  c3: ['Quick to rescue', '快速补救'], c3t: ['Adding collateral or repaying needs your wallet alone, so a loan is saved without delay.', '追加抵押品或还款只需钱包,可立即挽救仓位。'],
  marketsTitle: ['Borrow USDG against leading assets', '以主流资产抵押借出 USDG'], marketsText: ['One USDG pool. Each collateral is a separate position.', '单一 USDG 资金池,每种抵押品为独立仓位。'], viewAll: ['View all markets', '查看全部市场'],
  limitsTitle: ['What two keys do not protect', '两把密钥无法保护的部分'],
  l1: ['The code.', '代码。'], l1t: ['It has not been audited. A bug could lose funds.', '尚未经过审计,漏洞可能导致资金损失。'], l2: ['What we build on.', '底层设施。'], l2t: ['X Layer, USDG and the price feeds still use classical signatures.', 'X Layer、USDG 和价格源仍使用传统签名。'],
  l3: ['Both keys at once.', '两把密钥同时被盗。'], l3t: ['Keep the key file on another device than your wallet.', '请将密钥文件保存在钱包以外的设备上。'], l4: ['A lost wallet.', '丢失钱包。'], l4t: ['Nobody can restore it, and the money stays locked.', '任何人都无法恢复,资金将被锁定。'], l5: ['Liquidation.', '清算。'], l5t: ['A loan above its limit is closed without either key.', '超过上限的借款会被清算,不需要任何密钥。'],
  supply: ['Supply', '存入'], withdraw: ['Withdraw', '提取'], borrow: ['Borrow', '借款'], repay: ['Repay', '还款'], deposit: ['Add', '存入'], takeBack: ['Remove', '取回'],
  totalSupplied: ['Total supplied', '总存款'], totalBorrowed: ['Total borrowed', '总借款'], available: ['Available', '可用'], utilization: ['Utilization', '利用率'], supplyApy: ['Supply APY', '存款年化'], borrowApy: ['Borrow APY', '借款年化'],
  collateral: ['Collateral', '抵押品'], price: ['Price', '价格'], maxLtv: ['Max borrow', '最高可借'], liquidation: ['Liquidated above', '清算线'], borrowed: ['Borrowed', '已借出'], room: ['Loan limit', '借款上限'], bonus: ['Liquidation bonus', '清算奖励'], colCap: ['Collateral limit', '抵押上限'], oracle: ['Price sources', '价格来源'], oracleValue: ['Chainlink and Uniswap V3', 'Chainlink 与 Uniswap V3'], contract: ['Token contract', '代币合约'],
  earnTitle: ['Earn on USDG', 'USDG 存款'], earnText: ['Borrowers pay the interest. You withdraw with both keys, as far as the pool has free USDG.', '利息由借款人支付。提取需两把密钥,并取决于资金池的可用 USDG。'],
  curve: ['Interest rate model', '利率模型'], curveText: ['The borrow rate climbs steeply above 80% utilization to bring money back.', '利用率超过 80% 后借款利率迅速上升,促使资金回流。'], now: ['Now', '当前'], capRow: ['Pool deposits / limit', '资金池存款 / 上限'],
  rateNote: ['Rates change constantly and are not guaranteed. Suppliers bear losses from bad debt.', '利率持续变化,不作保证。坏账损失由存款人承担。'],
  amount: ['Amount', '数量'], max: ['Max', '最大'], wallet: ['Wallet', '钱包'], inAccount: ['In your account', '账户内'], enter: ['Enter an amount', '请输入数量'], tooMuch: ['More than available', '超过可用数量'], free: ['Free in the pool', '资金池可用'],
  colValue: ['Collateral value', '抵押品价值'], debt: ['Loan', '借款'], health: ['Health', '健康度'], after: ['after', '操作后'], canBorrow: ['You can borrow', '您可借'], yearly: ['Interest per year', '年利息'],
  closedNote: ['New loans are closed for now: the price is not fresh or the two price sources disagree.', '暂时无法新增借款:价格不够新,或两个价格来源不一致。'], wrapNote: ['Your OKB is wrapped to WOKB automatically. 0.01 OKB stays for gas.', '您的 OKB 会自动封装为 WOKB,保留 0.01 OKB 用于支付手续费。'],
  simTitle: ['Your wallet may say “simulation failed”', '钱包可能提示“模拟失败”'], simText: ['Some wallets cannot run X Layer’s post-quantum signature check yet. We test this transaction on X Layer first and only open your wallet if it succeeds there. Confirm only if the wallet shows this contract:', '部分钱包尚无法运行 X Layer 的后量子签名验证。我们会先在 X Layer 上测试该交易,成功后才会打开钱包。仅当钱包显示以下合约时再确认:'],
  confirming: ['Confirm in your wallet…', '请在钱包中确认…'], pending: ['Waiting for the chain…', '等待链上确认…'], done: ['Done', '完成'], viewTx: ['View transaction', '查看交易'], unavailable: ['Not deployed yet', '尚未部署'],
  walletOnly: ['Needs your wallet', '只需钱包'], both: ['Needs both keys', '需要两把密钥'], receiver: ['Send to', '收款地址'], badAddress: ['Not a valid address.', '地址无效。'],
  net: ['Net worth', '净资产'], netText: ['Deposits and collateral, minus loans', '存款与抵押品减去借款'], connectTitle: ['Your two-key account', '您的双密钥账户'], connectText: ['Connect a wallet to open or view your account.', '连接钱包以创建或查看您的账户。'],
  inWallet: ['In your wallet', '钱包余额'], inWalletText: ['On X Layer, not deposited yet.', '位于 X Layer,尚未存入。'], unwrap: ['Turn into OKB', '换回 OKB'], use: ['Use as collateral', '用作抵押'], getUsdg: ['To supply you need USDG on X Layer. You can swap for it in your wallet.', '存入需要 X Layer 上的 USDG,可在您的钱包中兑换。'],
  collateralTotal: ['Collateral', '抵押品'], canStill: ['Can still borrow', '还可借'],
  addCol: ['Add collateral', '存入抵押品'], removeCol: ['Remove collateral', '取回抵押品'],
  allocation: ['Where your assets are', '资产分布'], history: ['Recent activity', '最近活动'], historyText: ['Transactions made in this browser.', '在此浏览器中完成的交易。'], noHistory: ['Nothing yet. Your next transaction shows up here.', '暂无记录,您的下一笔交易将显示在此处。'], fullHistory: ['Full history', '完整记录'],
  yourSupply: ['USDG deposit', 'USDG 存款'], yourLoans: ['Your loans', '您的借款'], noLoans: ['No collateral yet.', '暂无抵押品。'], manage: ['Manage', '管理'], safe: ['Safe', '安全'], limit: ['Liquidation', '清算'],
  setupTitle: ['Create your two-key account', '创建双密钥账户'], setupText: ['It takes about two minutes and one transaction. The second key is made in this browser. Rovelend never receives it.', '约需两分钟和一笔交易。第二把密钥在此浏览器中生成,Rovelend 不会收到。'], needAccount: ['Create your account first', '请先创建账户'],
  step1: ['Create key file', '创建密钥文件'], step2: ['Check the copy', '检查副本'], step3: ['Open account', '开通账户'],
  password: ['Password for the file', '文件密码'], repeat: ['Repeat the password', '重复密码'], passwordRule: ['At least 12 characters. Nobody can reset it.', '至少 12 个字符。任何人都无法重置。'], mismatch: ['The passwords differ.', '两次输入的密码不一致。'],
  create: ['Create key file', '创建密钥文件'], have: ['I already have a key file', '我已有密钥文件'], fresh: ['Create a new file instead', '改为创建新文件'], download: ['Download again', '重新下载'], copy: ['Copy as text', '复制为文本'], copied: ['Copied', '已复制'],
  store: ['Keep a copy away from this device, for example on a USB stick. Without the file, and without recovery, the money cannot be withdrawn.', '请在其他设备上也保存一份,例如 U 盘。没有该文件且未开启恢复时,资金无法提取。'], saved: ['I saved the file', '我已保存文件'],
  file: ['Key file', '密钥文件'], choose: ['Choose file', '选择文件'], paste: ['or paste its text', '或粘贴文件内容'], check: ['Check file', '检查文件'], working: ['Working…', '处理中…'], opened: ['The file opens and matches this account.', '文件可以打开,且与此账户匹配。'],
  recovery: ['If you lose the key file', '如果丢失密钥文件'], recOn: ['My wallet alone can replace it after', '仅凭钱包即可更换,等待'], days: ['days', '天'], recWarn: ['A thief with your wallet could start this too. You would have this long to cancel it with your key file, so check this page often.', '盗取您钱包的人也可以发起更换。在此期间您可以用密钥文件取消,因此请经常查看此页面。'], recOff: ['No recovery. The money is locked for good.', '不可恢复,资金将永久锁定。'],
  open: ['Open account', '开通账户'], secondKey: ['Post-quantum key', '后量子密钥'], keyText: ['Signs withdrawals and loans together with your wallet.', '与钱包共同签署提取和借款。'], recState: ['Recovery', '恢复'], off: ['Off', '关闭'], replace: ['Replace key', '更换密钥'], lost: ['I lost the key file', '密钥文件丢失'],
  replaceText: ['Make a new key file, then approve the change with your current one.', '创建新的密钥文件,然后用当前密钥批准更换。'], lostText: ['Make a new key file. It takes effect after the waiting time.', '创建新的密钥文件,等待期结束后生效。'], lostOff: ['Recovery is off for this account. Only the current key file can withdraw.', '此账户未开启恢复,只有当前密钥文件可以提取。'], current: ['Current key', '当前密钥'], start: ['Start recovery', '开始恢复'], back: ['Back', '返回'],
  recPending: ['A key replacement is under way. If you did not start it, your wallet is stolen: cancel it now, then withdraw to another wallet.', '正在更换密钥。如果不是您发起的,说明钱包已被盗:请立即取消,然后提取到其他钱包。'], ready: ['Takes effect from', '生效时间'], cancel: ['Cancel with key file', '用密钥文件取消'], finish: ['Finish replacement', '完成更换'],
  badFile: ['This is not a Rovelend key file, or it is damaged.', '这不是 Rovelend 密钥文件,或文件已损坏。'], badPassword: ['Wrong password, or the file was changed.', '密码错误,或文件已被修改。'], otherAccount: ['This file belongs to another account.', '此文件属于其他账户。'], wrongKey: ['This is an old key file. The account uses another key.', '这是旧的密钥文件,账户使用的是另一把密钥。'],
} satisfies Record<string, [en: string, zh: string]>;
export type Key = keyof typeof texts;

type Lang = 'en' | 'zh';
const Context = createContext<{ lang: Lang; setLang: (lang: Lang) => void; t: (key: Key) => string }>({ lang: 'en', setLang: () => {}, t: (k) => texts[k][0] });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setState] = useState<Lang>('en');
  useEffect(() => {
    const saved = localStorage.getItem('rove-lang');
    if (saved === 'zh' || (!saved && navigator.language.startsWith('zh'))) setState('zh');
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);
  const value = useMemo(
    () => ({
      lang,
      setLang: (next: Lang) => {
        localStorage.setItem('rove-lang', next);
        setState(next);
      },
      t: (key: Key) => texts[key]?.[lang === 'zh' ? 1 : 0] ?? key,
    }),
    [lang],
  );
  return <Context value={value}>{children}</Context>;
}

export const useLang = () => useContext(Context);
