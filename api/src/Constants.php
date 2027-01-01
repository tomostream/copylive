<?php

declare(strict_types=1);

const CL_SOL = 'So11111111111111111111111111111111111111112';
const CL_QUOTES_SOL = [
  'So11111111111111111111111111111111111111112' => ['SOL', 9],
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' => ['USDC', 6],
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' => ['USDT', 6],
];

const CL_EVM = [
  'base' => ['alchemy' => 'base-mainnet', 'native' => 'ETH', 'quotes' => [
      '0x4200000000000000000000000000000000000006' => 'WETH',
      '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' => 'USDC',
      '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2' => 'USDT',
      '0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca' => 'USDbC'],
    'explorer' => 'https://basescan.org/tx/'],
  'bnb' => ['alchemy' => 'bnb-mainnet', 'native' => 'BNB', 'quotes' => [
      '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c' => 'WBNB',
      '0x55d398326f99059ff775485246999027b3197955' => 'USDT',
      '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d' => 'USDC',
      '0xe9e7cea3dedca5984780bafc599bd69add087d56' => 'BUSD'],
    'explorer' => 'https://bscscan.com/tx/', 'rpc' => 'https://bsc-dataseed.bnbchain.org'],
];

const CL_BNB_ARCHIVE = 'https://bsc-mainnet.public.blastapi.io';
const CL_BNB_ARCHIVES = ['https://bsc-mainnet.public.blastapi.io', 'https://bsc-mainnet.gateway.tatum.io', 'https://bsc.meowrpc.com'];
