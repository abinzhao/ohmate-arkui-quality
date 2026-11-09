package io.quallens.service

import io.quallens.bridge.Protocol

/** 原始输入身份同时覆盖文档、文件位置及配置世代，revision 本身不足以证明一致。 */
data class InputIdentity(val url: String, val relative: String, val revision: Long, val hash: String, val epoch: Long) {
    fun matches(currentUrl: String, currentRelative: String, currentRevision: Long, text: String, currentEpoch: Long) =
        url == currentUrl && relative == currentRelative && revision == currentRevision &&
            epoch == currentEpoch && hash == Protocol.hash(text)
}
