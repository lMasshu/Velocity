<?php

declare(strict_types=1);

namespace StrideAdmin;

final class ApiResponse
{
    public function __construct(
        public readonly int $status,
        public readonly ?array $data,
        public readonly ?string $error,
    ) {}

    public function ok(): bool
    {
        return $this->status >= 200 && $this->status < 300;
    }
}

final class ApiClient
{
    private string $baseUrl;

    public function __construct(?string $baseUrl = null)
    {
        $this->baseUrl = rtrim($baseUrl ?? Config::apiBaseUrl(), '/');
    }

    public function get(string $path, ?string $jwt = null, array $query = []): ApiResponse
    {
        $url = $this->baseUrl . $path;
        if ($query !== []) {
            $filtered = array_filter($query, static fn($v) => $v !== null && $v !== '');
            if ($filtered !== []) {
                $url .= '?' . http_build_query($filtered);
            }
        }
        return $this->request('GET', $url, null, $jwt);
    }

    public function post(string $path, array $payload, ?string $jwt = null): ApiResponse
    {
        return $this->request('POST', $this->baseUrl . $path, $payload, $jwt);
    }

    public function patch(string $path, array $payload, ?string $jwt = null): ApiResponse
    {
        return $this->request('PATCH', $this->baseUrl . $path, $payload, $jwt);
    }

    public function put(string $path, array $payload, ?string $jwt = null): ApiResponse
    {
        return $this->request('PUT', $this->baseUrl . $path, $payload, $jwt);
    }

    public function delete(string $path, ?string $jwt = null): ApiResponse
    {
        return $this->request('DELETE', $this->baseUrl . $path, null, $jwt);
    }

    /**
     * Télécharge une ressource binaire (ex. illustration de boss) depuis l'API interne.
     *
     * @return array{status: int, contentType: string, body: string}
     */
    public function getBinary(string $path): array
    {
        $ch = curl_init($this->baseUrl . $path);
        if ($ch === false) {
            return ['status' => 0, 'contentType' => '', 'body' => ''];
        }
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 3,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_FOLLOWLOCATION => false,
        ]);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $contentType = (string) curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
        curl_close($ch);

        return [
            'status' => $status,
            'contentType' => $contentType,
            'body' => is_string($body) ? $body : '',
        ];
    }

    private function request(string $method, string $url, ?array $payload, ?string $jwt): ApiResponse
    {
        $ch = curl_init($url);
        if ($ch === false) {
            return new ApiResponse(0, null, 'Impossible d’initialiser le client HTTP.');
        }

        $headers = ['Accept: application/json'];
        if ($jwt !== null && $jwt !== '') {
            $headers[] = 'Authorization: Bearer ' . $jwt;
        }

        $options = [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 3,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_HTTPHEADER => $headers,
        ];

        if ($payload !== null) {
            $json = json_encode($payload, JSON_UNESCAPED_UNICODE);
            if ($json === false) {
                curl_close($ch);
                return new ApiResponse(0, null, 'Sérialisation JSON impossible.');
            }
            $headers[] = 'Content-Type: application/json';
            $options[CURLOPT_HTTPHEADER] = $headers;
            $options[CURLOPT_POSTFIELDS] = $json;
        }

        curl_setopt_array($ch, $options);
        $rawBody = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlError = curl_error($ch);
        curl_close($ch);

        if ($rawBody === false) {
            return new ApiResponse(0, null, 'API interne inaccessible : ' . ($curlError !== '' ? $curlError : 'erreur réseau'));
        }

        $decoded = null;
        if ($rawBody !== '') {
            $parsed = json_decode($rawBody, true);
            if (is_array($parsed)) {
                $decoded = $parsed;
            }
        }

        $error = null;
        if ($status < 200 || $status >= 300) {
            $error = is_array($decoded) && isset($decoded['error']) && is_string($decoded['error'])
                ? $decoded['error']
                : 'Erreur API HTTP ' . $status;
        }

        return new ApiResponse($status, $decoded, $error);
    }
}
