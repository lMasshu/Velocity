<?php

declare(strict_types=1);

$ch = curl_init('http://127.0.0.1:8080/healthz.php');
if ($ch === false) {
    exit(1);
}
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 2,
    CURLOPT_TIMEOUT => 3,
]);
curl_exec($ch);
$status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);
exit($status === 200 ? 0 : 1);
