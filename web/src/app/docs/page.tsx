// SPDX-License-Identifier: MIT
import { Article } from '@/components/Article';
import { LIVE, TOKEN } from '@/lib/config';

export const metadata = { title: 'Docs' };

export default function Docs() {
  return <Article contents
    en={{ title: 'How Rovelend works', sections: [
      ['Status', LIVE
        ? 'The contracts run on X Layer and have not been independently audited. Deposits and loans are limited for that reason. You can lose everything you deposit.'
        : 'The contracts are written and tested, but neither audited nor deployed on X Layer. Everything below describes the code as it is planned to run.'],
      ['Your two-key account', 'Your deposits and loans belong to a small contract account that only you control. Money leaves it only with two approvals: a transaction from your wallet and a signature from your second key. That covers withdrawing USDG, borrowing, and taking collateral back. The receiver and the amount are part of what the key signs, and every signature works once. Supplying, adding collateral and repaying need the wallet alone.'],
      ['The second key', 'It is an ML-DSA-65 key, the signature scheme standardized by NIST as FIPS 204 to withstand quantum computers. X Layer verifies it with a contract built into the chain. The key is made in your browser and saved in a file encrypted with your password. Rovelend never receives the file, the key or the password.'],
      ['Losing a key', 'If you lose the key file and recovery is on, your wallet can replace the key after the waiting time you chose. During that time the current key can cancel the change. If recovery is off, or if you lose the wallet, nobody can release the money.'],
      ['What it does not protect', 'The second key guards your account, not the whole system. X Layer, USDG, the price feeds and the collateral tokens still rely on classical signatures. A bug in the contracts, a dishonest website or a computer that is under the control of someone else can also cost you your funds. Liquidation needs neither of your keys.'],
      ['The market', 'There is one USDG pool. Suppliers earn the interest that borrowers pay. Borrowers deposit WOKB, xETH or xSOL and draw USDG. Each collateral is a separate position with its own limits, and one does not cover the other.'],
      ['Rates', 'The borrow rate starts at 2% a year, rises to 12% at 80% utilization and then steeply, up to 92% at full utilization. The protocol keeps 15% of the interest, the rest goes to suppliers. Rates change constantly.'],
      ['Health and liquidation', 'Health is the collateral value times the liquidation threshold, divided by the loan. Below 1.0 anyone can repay part of the loan and take collateral plus a bonus. Add collateral or repay early to stay above it.'],
      ['Prices', 'Liquidations use Chainlink. New loans also need a 30 minute Uniswap V3 average: the lower price counts, and if the two differ too much, borrowing stops.'],
      ['Bad debt', 'If collateral does not cover a loan, the safety reserve pays first. What is left is a loss for the suppliers.'],
      ['Control', 'The contracts cannot be upgraded. Parameters, price sources and the rate model can be changed through a timelock with a 48 hour delay, and proposing a change needs two keys as well. A harmful change could drain the pool, so the delay lets users leave, as far as there is free USDG. A guardian can pause new loans and deposits at once.'],
      ['Token', `The only official ROVELEND token is ${TOKEN} on X Layer. It gives no claim on deposits, protocol revenue or votes, and you do not need it to use Rovelend. There is no promise about its price, and you can lose everything you put in.`],
      ['Origin', 'The lending pool builds on earlier open-source code under the MIT license. The two-key account is new. Rovelend is not affiliated with or endorsed by OKX, Chainlink, Uniswap or any token issuer.'],
    ] }}
    zh={{ title: 'Rovelend 如何运作', sections: [
      ['状态', LIVE ? '合约已在 X Layer 上运行,但尚未经过独立审计,因此存款和借款均设有上限。您可能损失全部存入资金。' : '合约已编写并测试,但尚未审计,也未部署到 X Layer。以下内容描述代码计划运行的方式。'],
      ['双密钥账户', '您的存款和借款属于一个仅由您控制的小型合约账户。资金转出需要两项批准:钱包发出的交易和第二把密钥的签名。这适用于提取 USDG、借款和取回抵押品。收款地址和数量包含在签名内容中,每个签名只能使用一次。存入、追加抵押品和还款只需钱包。'],
      ['第二把密钥', '该密钥采用 ML-DSA-65,即 NIST 为抵御量子计算机而标准化的签名方案 (FIPS 204)。X Layer 通过链上内置合约进行验证。密钥在您的浏览器中生成,并保存在用您的密码加密的文件中。Rovelend 不会收到文件、密钥或密码。'],
      ['丢失密钥', '如果丢失密钥文件且已开启恢复,您的钱包可在您选定的等待期后更换密钥。在此期间,当前密钥可以取消更换。如果未开启恢复或丢失钱包,任何人都无法释放资金。'],
      ['无法保护的部分', '第二把密钥保护的是您的账户,而非整个系统。X Layer、USDG、价格源和抵押代币仍依赖传统签名。合约漏洞、不诚实的网站或被他人控制的电脑也可能使您损失资金。清算不需要您的任何密钥。'],
      ['市场', '只有一个 USDG 资金池。存款人获得借款人支付的利息。借款人存入 WOKB、xETH 或 xSOL 并借出 USDG。每种抵押品为独立仓位,有各自的上限,彼此不互相担保。'],
      ['利率', '借款年利率从 2% 起,在利用率 80% 时升至 12%,之后快速上升,利用率 100% 时为 92%。协议保留利息的 15%,其余归存款人。利率持续变化。'],
      ['健康度与清算', '健康度等于抵押品价值乘以清算阈值再除以借款。低于 1.0 时,任何人都可偿还部分借款并获得抵押品及奖励。请及早追加抵押品或还款。'],
      ['价格', '清算使用 Chainlink 价格。新增借款还需要 Uniswap V3 的 30 分钟均价:取较低者,若两者偏差过大则停止借款。'],
      ['坏账', '若抵押品不足以覆盖借款,先由安全储备支付,剩余部分由存款人承担。'],
      ['控制权', '合约不可升级。参数、价格来源和利率模型可通过 48 小时时间锁变更,提出变更同样需要两把密钥。恶意变更可能掏空资金池,延迟的意义在于让用户有时间离开,但受可用 USDG 限制。守护者可立即暂停新的借款和存款。'],
      ['代币', `唯一官方 ROVELEND 代币位于 X Layer,地址为 ${TOKEN}。该代币不赋予对存款、协议收入或投票的任何权利,使用 Rovelend 也无需持有。我们不对其价格作任何承诺,您可能损失全部投入。`],
      ['来源', '借贷资金池基于早期的 MIT 许可开源代码。双密钥账户为全新开发。Rovelend 与 OKX、Chainlink、Uniswap 及任何代币发行方均无隶属或背书关系。'],
    ] }}
  />;
}
