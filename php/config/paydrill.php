<?php

declare(strict_types=1);

return [

    'url' => env('PAYDRILL_URL', 'http://127.0.0.1:4490'),

    'api_key' => env('PAYDRILL_API_KEY'),

    'webhook_secret' => env('PAYDRILL_WEBHOOK_SECRET'),

    /*
     * Token que as rotas de ataque do seu app exigem no ambiente local. Sem ele, elas recusam tudo.
     */
    'attack_token' => env('PAYDRILL_ATTACK_TOKEN'),

];
