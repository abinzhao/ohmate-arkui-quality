package io.ohmate

import com.google.gson.JsonObject
import io.ohmate.bridge.CoreBridgeClient
import org.junit.Test
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.*

class BridgeClientTest {
    private val node = "/Applications/DevEco-Studio.app/Contents/tools/node/bin/node"
    @Test fun `显式不可执行Node必须失败而非回退宿主`() {
        val directory = Files.createTempDirectory("ohmate-explicit-node-test")
        val script = directory.resolve("bridge.mjs")
        Files.writeString(script, """
            console.log(JSON.stringify({schemaVersion:'1.0',requestId:'hello',messageType:'hello',payload:{coreVersion:'0.1.0'}}));
            setInterval(()=>{},1000);
        """.trimIndent())
        val notExecutable = directory.resolve("not-executable")
        Files.writeString(notExecutable, "not a node executable")
        try {
            for (candidate in listOf(directory.resolve("missing"), notExecutable)) {
                val client = CoreBridgeClient(directory.toString(), entryProvider = { script })
                client.configuredNode = candidate.toString()
                try {
                    val failure = assertFails { client.request("scan", JsonObject()).result.get(5, TimeUnit.SECONDS) }
                    assertContains(failure.cause?.message ?: failure.message.orEmpty(), "显式 Node")
                    assertEquals("failed", client.state)
                    assertNull(client.pid)
                } finally { client.close() }
            }
        } finally {
            Files.deleteIfExists(script); Files.deleteIfExists(notExecutable); Files.deleteIfExists(directory)
        }
    }
    @Test fun `真实进程退出重试取消与关闭不可重新启动`() {
        val directory = Files.createTempDirectory("ohmate-bridge-test")
        val script = directory.resolve("bridge.mjs")
        Files.writeString(script, """
            import readline from 'node:readline';
            console.log(JSON.stringify({schemaVersion:'1.0',requestId:'hello',messageType:'hello',payload:{coreVersion:'0.1.0'}}));
            readline.createInterface({input:process.stdin}).on('line',line=>{
              const r=JSON.parse(line);
              if(r.messageType==='cancel')console.log(JSON.stringify({schemaVersion:'1.0',requestId:r.requestId,messageType:'cancelled'}));
              else if(r.taskType==='exit')process.exit(3);
              else {
                console.error('noisy stderr');
                console.log(JSON.stringify({schemaVersion:'1.0',requestId:r.requestId,messageType:'progress',progress:0.1}));
              }
            });
        """.trimIndent())
        val client = CoreBridgeClient(directory.toString(), { node }, { script })
        try {
            val started = CountDownLatch(1)
            val first = client.request("scan", JsonObject()) { started.countDown() }
            assertTrue(started.await(5, TimeUnit.SECONDS))
            assertNotNull(client.pid)
            client.cancel(first.id)
            assertTrue(first.result.isCancelled)
            val exited = client.request("exit", JsonObject())
            assertFails { exited.result.get(5, TimeUnit.SECONDS) }
            assertEquals("failed", client.state)
            assertFails { client.request("scan", JsonObject()).result.get(5, TimeUnit.SECONDS) }
            client.retry()
            val restarted = CountDownLatch(1)
            val retried = client.request("scan", JsonObject()) { restarted.countDown() }
            assertTrue(restarted.await(5, TimeUnit.SECONDS))
            assertNotEquals(first.id, retried.id)
            val pid = client.pid!!
            client.close()
            assertTrue(retried.result.isCancelled)
            ProcessHandle.of(pid).ifPresent { it.onExit().get(5, TimeUnit.SECONDS) }
            assertFails { client.request("scan", JsonObject()) }
        } finally {
            client.close()
            Files.deleteIfExists(script); Files.deleteIfExists(directory)
        }
    }
    @Test fun `启动被阻塞时请求取消和关闭均不阻塞调用者`() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val callers = Executors.newSingleThreadExecutor()
        val client = CoreBridgeClient(".", {
            entered.countDown(); release.await(5, TimeUnit.SECONDS); node
        }, { java.nio.file.Path.of("/nonexistent/ohmate-bridge.mjs") })
        try {
            val request = callers.submit<io.ohmate.bridge.BridgeRequest> { client.request("scan", JsonObject()) }
                .get(250, TimeUnit.MILLISECONDS)
            assertTrue(entered.await(1, TimeUnit.SECONDS))
            callers.submit { client.cancel(request.id) }.get(250, TimeUnit.MILLISECONDS)
            assertTrue(request.result.isCancelled)
            callers.submit { client.close() }.get(250, TimeUnit.MILLISECONDS)
        } finally { release.countDown(); client.close(); callers.shutdownNow() }
    }
    @Test fun `启动中重试后旧启动失败不能破坏新请求`() {
        val directory = Files.createTempDirectory("ohmate-retry-test")
        val script = directory.resolve("bridge.mjs")
        Files.writeString(script, """
            import readline from 'node:readline';
            console.log(JSON.stringify({schemaVersion:'1.0',requestId:'hello',messageType:'hello',payload:{coreVersion:'0.1.0'}}));
            readline.createInterface({input:process.stdin}).on('line',line=>{
              const r=JSON.parse(line);
              console.log(JSON.stringify({schemaVersion:'1.0',requestId:r.requestId,messageType:'progress',progress:0.5}));
            });
        """.trimIndent())
        val entered = CountDownLatch(1); val release = CountDownLatch(1)
        var first = true
        val client = CoreBridgeClient(directory.toString(), {
            if (first) { first = false; entered.countDown(); release.await(5, TimeUnit.SECONDS) }; node
        }, { script })
        try {
            val old = client.request("scan", JsonObject())
            assertTrue(entered.await(2, TimeUnit.SECONDS)); client.retry()
            val completed = CountDownLatch(1)
            val fresh = client.request("scan", JsonObject()) { completed.countDown() }
            release.countDown()
            assertTrue(completed.await(5, TimeUnit.SECONDS))
            assertTrue(old.result.isCancelled)
            assertFalse(fresh.result.isCompletedExceptionally)
            assertEquals("ready", client.state)
        } finally { release.countDown(); client.close(); Files.deleteIfExists(script); Files.deleteIfExists(directory) }
    }
}
