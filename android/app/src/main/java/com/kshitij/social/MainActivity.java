package com.kshitij.social;

import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Bridge bridge = getBridge();
        if (bridge == null) {
            return;
        }

        String apiBaseUrl = bridge.getConfig().getPluginConfiguration("KshitijNetwork").getString("apiBaseUrl");
        if (apiBaseUrl == null || apiBaseUrl.isEmpty()) {
            return;
        }

        bridge.setWebViewClient(new NativeApiWebViewClient(bridge, Uri.parse(apiBaseUrl)));
        bridge.getWebView().reload();
    }

    private static class NativeApiWebViewClient extends BridgeWebViewClient {

        private final Uri apiOrigin;

        NativeApiWebViewClient(Bridge bridge, Uri apiOrigin) {
            super(bridge);
            this.apiOrigin = apiOrigin;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if (!isApiRequest(request.getUrl()) || !isReadRequest(request.getMethod())) {
                return super.shouldInterceptRequest(view, request);
            }

            return proxyRequest(request);
        }

        private boolean isApiRequest(Uri requestUrl) {
            return apiOrigin.getScheme() != null
                && apiOrigin.getScheme().equalsIgnoreCase(requestUrl.getScheme())
                && apiOrigin.getHost() != null
                && apiOrigin.getHost().equalsIgnoreCase(requestUrl.getHost())
                && effectivePort(apiOrigin) == effectivePort(requestUrl);
        }

        private boolean isReadRequest(String method) {
            return "GET".equalsIgnoreCase(method) || "HEAD".equalsIgnoreCase(method);
        }

        private int effectivePort(Uri uri) {
            if (uri.getPort() != -1) {
                return uri.getPort();
            }
            return "https".equalsIgnoreCase(uri.getScheme()) ? 443 : 80;
        }

        private WebResourceResponse proxyRequest(WebResourceRequest request) {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(request.getUrl().toString()).openConnection();
                connection.setRequestMethod(request.getMethod());
                connection.setConnectTimeout(120000);
                connection.setReadTimeout(120000);

                for (Map.Entry<String, String> header : request.getRequestHeaders().entrySet()) {
                    String name = header.getKey();
                    if (!"host".equalsIgnoreCase(name)
                        && !"connection".equalsIgnoreCase(name)
                        && !"content-length".equalsIgnoreCase(name)
                        && !"accept-encoding".equalsIgnoreCase(name)
                        && !"cookie".equalsIgnoreCase(name)) {
                        connection.setRequestProperty(name, header.getValue());
                    }
                }

                int statusCode = connection.getResponseCode();
                InputStream stream = statusCode >= 400 ? connection.getErrorStream() : connection.getInputStream();
                if (stream == null) {
                    stream = new ByteArrayInputStream(new byte[0]);
                }

                String[] contentType = parseContentType(connection.getContentType());
                Map<String, String> responseHeaders = copyResponseHeaders(connection.getHeaderFields());
                InputStream responseStream = new DisconnectingInputStream(stream, connection);
                return new WebResourceResponse(
                    contentType[0],
                    contentType[1],
                    statusCode,
                    responseMessage(connection),
                    responseHeaders,
                    responseStream
                );
            } catch (IOException error) {
                if (connection != null) {
                    connection.disconnect();
                }
                Log.e("KSHITIJ", "Native request failed: " + request.getUrl(), error);
                byte[] body = "Could not load the hosted page resource.".getBytes();
                return new WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    502,
                    "Bad Gateway",
                    new HashMap<>(),
                    new ByteArrayInputStream(body)
                );
            }
        }

        private String[] parseContentType(String header) {
            String mimeType = "text/plain";
            String encoding = "UTF-8";
            if (header == null) {
                return new String[] { mimeType, encoding };
            }

            String[] parts = header.split(";", 2);
            mimeType = parts[0].trim();
            if (parts.length == 2) {
                for (String parameter : parts[1].split(";")) {
                    String trimmed = parameter.trim();
                    if (trimmed.toLowerCase(Locale.ROOT).startsWith("charset=")) {
                        encoding = trimmed.substring("charset=".length()).replace("\"", "");
                    }
                }
            }
            return new String[] { mimeType, encoding };
        }

        private Map<String, String> copyResponseHeaders(Map<String, List<String>> headers) {
            Map<String, String> result = new HashMap<>();
            for (Map.Entry<String, List<String>> header : headers.entrySet()) {
                String name = header.getKey();
                List<String> values = header.getValue();
                if (name == null || values == null || values.isEmpty()
                    || "connection".equalsIgnoreCase(name)
                    || "transfer-encoding".equalsIgnoreCase(name)
                    || "content-encoding".equalsIgnoreCase(name)
                    || "set-cookie".equalsIgnoreCase(name)
                    || "set-cookie2".equalsIgnoreCase(name)) {
                    continue;
                }

                StringBuilder value = new StringBuilder();
                for (String item : values) {
                    if (value.length() > 0) {
                        value.append(", ");
                    }
                    value.append(item);
                }
                result.put(name, value.toString());
            }
            return result;
        }

        private String responseMessage(HttpURLConnection connection) {
            try {
                String message = connection.getResponseMessage();
                return message == null || message.isEmpty() ? "OK" : message;
            } catch (IOException error) {
                return "OK";
            }
        }
    }

    private static class DisconnectingInputStream extends FilterInputStream {

        private final HttpURLConnection connection;

        DisconnectingInputStream(InputStream stream, HttpURLConnection connection) {
            super(stream);
            this.connection = connection;
        }

        @Override
        public void close() throws IOException {
            try {
                super.close();
            } finally {
                connection.disconnect();
            }
        }
    }
}
