// SPDX-License-Identifier: MIT
import { Article } from '@/components/Article';

// A plain draft, not legal advice: have it reviewed before launch.
export const metadata = { title: 'Terms' };

export default function Terms() {
  return <Article
    en={{ title: 'Terms', sections: [
      ['Use at your own risk', 'Rovelend is an interface to smart contracts for X Layer. It never holds your assets or keys. Contracts can contain errors, digital assets are volatile and you can lose everything you deposit.'],
      ['No advice, no promise', 'Nothing here is an offer, a solicitation or financial advice. Rates are not guaranteed and parameters can change.'],
      ['Your responsibility', 'You are responsible for your wallet, your taxes and for following the law where you live. Do not use Rovelend where that is not allowed. If you lose your wallet or key file, nobody can restore it for you.'],
    ] }}
    zh={{ title: '条款', sections: [
      ['风险自负', 'Rovelend 是 X Layer 智能合约的界面,从不保管您的资产或密钥。合约可能存在错误,数字资产价格波动,您可能损失全部存入资金。'],
      ['不构成建议或承诺', '本网站内容不构成要约、招揽或财务建议。利率不作保证,参数可能变化。'],
      ['您的责任', '您需自行负责钱包安全、税务以及遵守所在地法律。请勿在不允许的地区使用 Rovelend。若您丢失钱包或密钥文件,任何人都无法为您恢复。'],
    ] }}
  />;
}
