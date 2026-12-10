import React from 'react'
import styled from 'styled-components'

const LOADING_TIPS = [
  '音频画面对不齐？试试把模型的思考强度开到最高',
  '模型回答被中断，还可以发送继续让vectcut继续回答',
  '先让vectcut生成一条视频确认画面节奏，再让他制作草稿',
  '讲清楚你想要发布的平台，vectcut会针对性的优化',
  '在右侧打开工作空间，然后打开你素材所在的文件夹',
  '生成的草稿需要导出到剪映里才能查看',
  '配音不好听想要换个音色？可以在音频工具里找到合适的音色',
  '使用克隆音色功能，克隆自己的音色',
  'GPT Image 2.6现在可以生成透明背景的gif图了',
  'Minimax生成的视频比较便宜，但是效果不如Seedance',
  '想要保持语速语调不变只换音色？试试变声功能',
  '想要生成多人对话的音频？试试AI音频生成的功能。',
  'vectcut不仅仅可以生成人声，还可以生成雨声、流水声等环境音',
  '忘记拍摄素材？试试让vectcut搜索你想要的视频、画面、音频',
  '只想给视频加个字幕？跟vectcut说我想套用字幕模版',
  '想要去气口？直接说！',
  '把照片发给vectcut，让他制作一条你自己的数字人视频。',
  '在剪映里制作好预设样式，然后通过#导入，让vectcut模仿',
  '不知道拍什么？让vectcut全网搜热点',
  '想看竞对的销售情况？让vectcut去搜索',
  '参考视频就是最好的提示词！',
  '视频处理都在本地，vectcut偶尔需要截图上传到云端以理解内容',
  '混剪的视频素材，会缓存打标结果，下次就不需要再次打标',
  '这个结果比较满意？让vectcut保存成技能，下次通过@直接触发',
  '正在对话的任务，也可以发送消息，vectcut会等任务结束自动发送',
  '在设置页面里可以清理 vectcut 的缓存文件以释放磁盘空间',
  '生成草稿要比生成视频更加消耗token，但是草稿可以人工精调',
  '怀疑一条视频是AI生成或者某个片段是AI生成，发给vectcut检测',
  '同一个工作空间里的对话，共享操作文件',
  '一个对话太长，不仅会导致tokens消耗增多，也会导致效果下降',
  '只需要一个链接，vectcut就能模仿复刻',
  '只需一张图片，vectcut也能找到匹配的对标视频',
  'vectcut还不能把剪映音效库和字体直出视频，只能生成草稿',
  '在左侧打开会话列表，可以在同一个工作空间里新建会话',
  '命中缓存可以大幅降低tokens成本，所以对话过程不要轻易切换模型',
  '剧情广告类型的视频复刻，最好先让他复刻好开头的AI剧情再做后面的混剪',
  'AI剧情钩子视频，可以先让vectcut复刻开头，没问题再继续',
  'vectcut现在可以生成背景音乐',
  'vectcut现在支持700多种文字动画，跟他说换个文字动画试一试',
  '想要可编辑的草稿？直接跟vectcut说生成一个剪映草稿并导出',
  'vectcut会自动选择你收藏的音色进行配音',
  '现在生成AI视频的时候，vectcut会弹出不同模型的预览对比'
] as const

const LoadingTip: React.FC = () => {
  const [tipIndex, setTipIndex] = React.useState(() => Math.floor(Math.random() * LOADING_TIPS.length))

  React.useEffect(() => {
    const timer = window.setInterval(() => {
      setTipIndex((previous) => {
        // Pick uniformly from all tips except the currently visible one.
        const next = Math.floor(Math.random() * (LOADING_TIPS.length - 1))
        return next >= previous ? next + 1 : next
      })
    }, 12000)
    return () => window.clearInterval(timer)
  }, [])

  return <TipText className="message-loading-tip">{LOADING_TIPS[tipIndex]}</TipText>
}

const TipText = styled.span`
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 12px;
  line-height: 1.5;
  color: #8c8c8c;
`

export default React.memo(LoadingTip)
