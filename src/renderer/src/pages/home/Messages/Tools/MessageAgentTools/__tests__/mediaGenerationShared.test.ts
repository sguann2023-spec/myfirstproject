import { describe, expect, it } from 'vitest'

import { buildPreviewSrc, getAudioUrl, getMediaGenerationVariant, getDigitalHumanVideoUrl, getImageUrl, getPrompt, parseOutput } from '../mediaGenerationShared'

describe('mediaGenerationShared.buildPreviewSrc', () => {
  it.each([
    ['C:\\Users\\User\\audio files\\speech.mp3', 'file:///C:/Users/User/audio%20files/speech.mp3'],
    ['D:/audio/speech.mp3', 'file:///D:/audio/speech.mp3'],
    ['C:\\Users\\用户\\speech.mp3', 'file:///C:/Users/%E7%94%A8%E6%88%B7/speech.mp3'],
    ['\\\\server\\share\\audio files\\speech.mp3', 'file://server/share/audio%20files/speech.mp3'],
    ['/Users/user/audio files/speech.mp3', 'file:///Users/user/audio%20files/speech.mp3'],
    ['file:///C:/audio/speech.mp3', 'file:///C:/audio/speech.mp3'],
    ['https://example.com/speech.mp3', 'https://example.com/speech.mp3'],
    ['blob:https://example.com/audio', 'blob:https://example.com/audio'],
    ['data:audio/mpeg;base64,AAAA', 'data:audio/mpeg;base64,AAAA']
  ])('normalizes %s into a playable source', (source, expected) => {
    expect(buildPreviewSrc(source)).toBe(expected)
  })

  it('keeps the artifact audio source playable when output contains a Windows path', () => {
    const output = parseOutput({ status: 'completed', audio_url: 'C:\\audio\\speech.mp3', duration_seconds: 9 })
    expect(buildPreviewSrc(getAudioUrl(output))).toBe('file:///C:/audio/speech.mp3')
  })

  it.each([undefined, '', '   ', 'audio/speech.mp3'])('rejects empty or relative source %s', (source) => {
    expect(buildPreviewSrc(source)).toBeUndefined()
  })
})

describe('mediaGenerationShared.getPrompt', () => {
  it('prefers prompt from input content text items', () => {
    expect(
      getPrompt(
        {
          content: [
            { type: 'audio_url', audio_url: { url: 'file:///tmp/demo.mp3' } },
            { type: 'text', text: '模仿音色生成自我介绍视频' }
          ]
        },
        null
      )
    ).toBe('模仿音色生成自我介绍视频')
  })

  it('falls back to request content text items when flat prompt is missing', () => {
    expect(
      getPrompt(null, {
        request: {
          content: [
            { type: 'image_url', image_url: { url: 'file:///tmp/frame.png' } },
            { type: 'text', text: '让画面动起来' }
          ]
        }
      })
    ).toBe('让画面动起来')
  })

  it('uses copywriting for seedance digital human prompt', () => {
    expect(
      getPrompt(
        {
          imageUrl: 'file:///tmp/avatar.png',
          voiceId: 'gv_demo_voice',
          copywriting: '退休后最香的旅游，从不是走马观花赶景点。'
        },
        null
      )
    ).toBe('退休后最香的旅游，从不是走马观花赶景点。')
  })
})

describe('mediaGenerationShared.parseOutput', () => {
  it('unwraps media generation wrapper and finds nested output image url', () => {
    const parsed = parseOutput({
      response: {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              status: 'success',
              output: {
                image_url: 'https://example.com/generated.png'
              }
            })
          }
        ]
      },
      responseRaw: {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              status: 'success',
              output: {
                image_url: 'https://example.com/generated.png'
              }
            })
          }
        ]
      }
    })

    expect(getImageUrl(parsed)).toBe('https://example.com/generated.png')
  })

  it('unwraps nested result payload returned by image generation', () => {
    const parsed = parseOutput({
      responseRaw: {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: '',
              status: 'success',
              result: {
                billing: {
                  consume: 3
                },
                image: 'https://example.com/result.jpg'
              },
              success: true
            })
          }
        ]
      }
    })

    expect(parsed).toEqual({
      error: '',
      status: 'success',
      result: {
        billing: {
          consume: 3
        },
        image: 'https://example.com/result.jpg'
      },
      success: true
    })
    expect(getImageUrl(parsed)).toBe('https://example.com/result.jpg')
  })

  it('unwraps lip sync digital human payload and finds nested upstream video url', () => {
    const parsed = parseOutput({
      responseRaw: {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              billing: {
                consume: 400
              },
              digital_human_url: '',
              message: '5',
              task_status: '5',
              upstream_response: {
                Resp: {
                  duration: 39,
                  customer_paths: {
                    customer_video_url: 'https://media.pixverseai.cn/openapi/source-video.mp4',
                    lip_sync_audio_url: 'https://media.pixverseai.cn/openapi/source-audio.mp3'
                  },
                  url: 'https://media.pixverseai.cn/pixverse/final-video.mp4'
                }
              }
            })
          }
        ]
      }
    })

    expect(parsed).toMatchObject({
      billing: {
        consume: 400
      },
      task_status: '5'
    })
    expect(getDigitalHumanVideoUrl(parsed)).toBe('https://media.pixverseai.cn/pixverse/final-video.mp4')
  })
})


describe('audio generation tool recognition', () => {
  it.each([
    'generate_seed_audio',
    'mcp__sound__generate_seed_audio',
    'mcp__vectcut__sound__generate_seed_audio',
    'mcp__seed-audio__generate_seed_audio',
    'mcp__vectcut__seed-audio__generate_seed_audio'
  ])('routes %s to the audio card', (toolName) => {
    expect(getMediaGenerationVariant(toolName)).toBe('audio')
  })
})

describe('default avatar tool recognition', () => {
  it.each(['', 'mcp__digital-human__', 'mcp__vectcut__digital-human__'])('recognizes canonical and legacy avatar names with prefix %s', (prefix) => {
    expect(getMediaGenerationVariant(`${prefix}create_default_image_driven_digital_human`)).toBe('digitalHuman')
    expect(getMediaGenerationVariant(`${prefix}create_seedance_digital_human`)).toBe('digitalHuman')
    expect(getMediaGenerationVariant(`${prefix}create_image_driven_digital_human`)).toBe('digitalHuman')
  })
})
