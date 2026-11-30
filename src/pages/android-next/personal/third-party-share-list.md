---
layout: '~/layouts/Typo.astro'
---

# 微喇实时对讲第三方信息共享清单

- 更新日期：2026年11月19日
- 生效日期：2026年11月19日

为向您提供地图定位、崩溃统计、支付、文件存储等服务，本应用接入了以下第三方 SDK。我们仅出于本清单所列目的与第三方共享必要的信息，并要求第三方按照其隐私政策及相关法律法规采取保护措施。第三方 SDK 的接入详情如下：

## 一、地图与定位类

- **地图 SDK（高德）**
  - 第三方开发者：北京高德图强科技有限公司
  - 业务场景：展示用户位置及地图
  - 共享的个人信息：位置信息，以及涉及定位技术需要处理的设备信息（设备序列号/IMEI/OAID/UUID/Android ID/SIM 卡 IMSI）、IP 地址、GNSS 信息、基站信息、WiFi 状态、WiFi 参数、WiFi 列表、信号强度信息、蓝牙信息、传感器信息（矢量、地磁、加速度、陀螺仪、方向、光敏、压力、重力、计步、台阶检测）、已安装 APP 信息
  - 共享方式：后台静默收集
  - 隐私政策：[https://lbs.amap.com/pages/privacy/](https://lbs.amap.com/pages/privacy/)

- **定位 SDK（高德）**
  - 第三方开发者：北京高德图强科技有限公司
  - 业务场景：获取位置信息
  - 共享的个人信息：位置信息、经纬度，以及涉及定位技术需要处理的设备信息（设备序列号/IMEI/OAID/UUID/Android ID/SIM 卡 IMSI）、IP 地址、GNSS 信息、基站信息、WiFi 状态、WiFi 参数、WiFi 列表、信号强度信息、蓝牙信息、传感器信息（矢量、地磁、加速度、陀螺仪、方向、光敏、压力、重力、计步、台阶检测）、已安装 APP 信息
  - 共享方式：后台静默收集
  - 隐私政策：[https://lbs.amap.com/pages/privacy/](https://lbs.amap.com/pages/privacy/)

## 二、统计与崩溃分析类

- **Bugly Android（腾讯）**
  - 第三方开发者：深圳市腾讯计算机系统有限公司
  - 业务场景：统计崩溃日志、提升应用稳定性
  - 共享的个人信息：硬件型号、操作系统版本、已安装 APP 信息、设备配置、设备信息（设备序列号/IMEI/OAID/UUID/Android ID/SIM 卡 IMSI）、网络设备硬件地址（MAC）
  - 共享方式：后台静默收集
  - 隐私政策：[https://privacy.qq.com/document/preview/fc748b3d96224fdb825ea79e132c1a56](https://privacy.qq.com/document/preview/fc748b3d96224fdb825ea79e132c1a56)

## 三、支付类

- **微信 OpenSDK Android（腾讯）**
  - 第三方开发者：深圳市腾讯计算机系统有限公司
  - 业务场景：微信支付
  - 共享的个人信息：设备信息（设备序列号/IMEI/OAID/UUID/Android ID/SIM 卡 IMSI）、网络设备硬件地址（MAC）、网络身份标识信息：IP 地址（粗略的位置信息）、日志信息
  - 共享方式：后台静默收集
  - 隐私政策：[https://support.weixin.qq.com/cgi-bin/mmsupportacctnodeweb-bin/pages/RYiYJkLOrQwu0nb8](https://support.weixin.qq.com/cgi-bin/mmsupportacctnodeweb-bin/pages/RYiYJkLOrQwu0nb8)

## 四、存储类

- **对象存储 OSS Android SDK（阿里云）**
  - 第三方开发者：阿里云计算有限公司
  - 业务场景：文件、消息存储
  - 共享的个人信息：设备信息（设备序列号/IMEI/OAID/UUID/Android ID/SIM 卡 IMSI）、硬件型号、网络设备硬件地址（MAC）、网络身份标识信息：IP 地址（粗略的位置信息）、日志信息
  - 共享方式：后台静默收集
  - 隐私政策：[https://terms.alicdn.com/legal-agreement/terms/privacy_policy_full/20240202100310511/20240202100310511.html](https://terms.alicdn.com/legal-agreement/terms/privacy_policy_full/20240202100310511/20240202100310511.html)

本清单将随第三方 SDK 的接入或变更及时更新。如您对本清单有任何疑问、意见或建议，请联系我们：

深圳市沃特实业有限公司

地址：深圳市福田区彩田路彩虹新都彩云阁17A

电子邮箱：sales@weila.hk
