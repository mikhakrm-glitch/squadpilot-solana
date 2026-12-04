"use client";

import React, { useMemo, useState } from "react";
import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { CheckCircle2, ExternalLink, FileCheck2, ShieldCheck, Wallet } from "lucide-react";
import type { SquadsV4ProposalPayload } from "@/lib/solana/squadsProposal";

const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const DEVNET_RPC_URL = "https://api.devnet.solana.com";

interface SolanaWalletProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toBase58(): string; toString(): string } | null;
  connect: () => Promise<{ publicKey: { toBase58(): string; toString(): string } }>;
  disconnect?: () => Promise<void>;
  signAndSendTransaction?: (tx: Transaction) => Promise<{ signature: string }>;
  signTransaction?: (tx: Transaction) => Promise<Transaction>;
}

function detectProvider(): { name: string; provider: SolanaWalletProvider } | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    phantom?: { solana?: SolanaWalletProvider };
    solana?: SolanaWalletProvider;
    solflare?: SolanaWalletProvider;
  };
  if (win.phantom?.solana?.isPhantom) {
    return { name: "Phantom", provider: win.phantom.solana };
  }
  if (win.solana?.isPhantom) {
    return { name: "Phantom", provider: win.solana };
  }
  if (win.solflare?.isSolflare) {
    return { name: "Solflare", provider: win.solflare };
  }
  if (win.solana) {
    return { name: "Solana Wallet", provider: win.solana };
  }
  return null;
}

interface DevnetTreasuryCommitProps {
  proposal: SquadsV4ProposalPayload;
  simpleMode?: boolean;
}

export function DevnetTreasuryCommit({ proposal, simpleMode = false }: DevnetTreasuryCommitProps) {
  const [walletName, setWalletName] = useState<string | null>(null);
  const [connectedPubkey, setConnectedPubkey] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [txSignature, setTxSignature] = useState<string | null>(null);
  const [paperPreviewOpen, setPaperPreviewOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const memoText = useMemo(() => {
    return JSON.stringify({
      app: "SquadPilot",
      schema: proposal.schema,
      vault: proposal.vaultAddress,
      digest: proposal.attestationDigest,
      totalUsd: Math.round(proposal.summary.totalValueUsd),
      runwayMo: Number(proposal.summary.stablecoinRunwayMonths.toFixed(1)),
      breaches: proposal.summary.breachCount,
      actions: proposal.summary.actionsCount,
      estUsdcOut: Math.round(proposal.summary.estimatedTotalUsdcOut),
    });
  }, [proposal]);

  const memoByteLength = useMemo(() => {
    return new TextEncoder().encode(memoText).length;
  }, [memoText]);

  const handleConnect = async () => {
    setErrorMsg(null);
    const detected = detectProvider();
    if (!detected) {
      setErrorMsg(
        "No Phantom or Solflare browser extension detected. Use Paper Execution Preview below or install Phantom/Solflare on Devnet."
      );
      setPaperPreviewOpen(true);
      return;
    }

    try {
      const res = await detected.provider.connect();
      const pubkey =
        res?.publicKey?.toBase58?.() ??
        detected.provider.publicKey?.toBase58?.() ??
        null;
      if (!pubkey) {
        setErrorMsg("Wallet connected without a readable public key.");
        return;
      }
      setWalletName(detected.name);
      setConnectedPubkey(pubkey);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Wallet connection cancelled.");
    }
  };

  const handleDisconnect = async () => {
    const detected = detectProvider();
    try {
      await detected?.provider?.disconnect?.();
    } catch {
      // Ignore disconnect errors from wallet extension
    }
    setWalletName(null);
    setConnectedPubkey(null);
    setTxSignature(null);
    setErrorMsg(null);
  };

  const handleCommitDevnetMemo = async () => {
    setErrorMsg(null);
    setTxSignature(null);
    const detected = detectProvider();
    if (!detected || !connectedPubkey) {
      setErrorMsg("Connect Phantom or Solflare first to sign a Devnet Memo transaction.");
      return;
    }

    setCommitting(true);
    try {
      const connection = new Connection(DEVNET_RPC_URL, "confirmed");
      const feePayer = new PublicKey(connectedPubkey);
      const { blockhash, lastValidBlockHeight } =
        await connection.getLatestBlockhash("confirmed");

      const encoded = new TextEncoder().encode(memoText);
      const data =
        typeof Buffer !== "undefined"
          ? Buffer.from(encoded)
          : (encoded as unknown as Buffer);

      const ix = new TransactionInstruction({
        keys: [{ pubkey: feePayer, isSigner: true, isWritable: true }],
        programId: MEMO_PROGRAM_ID,
        data,
      });

      const tx = new Transaction({
        feePayer,
        blockhash,
        lastValidBlockHeight,
      }).add(ix);

      let signature: string;
      if (detected.provider.signAndSendTransaction) {
        const result = await detected.provider.signAndSendTransaction(tx);
        signature = result.signature;
      } else if (detected.provider.signTransaction) {
        const signed = await detected.provider.signTransaction(tx);
        const rawTx = await Promise.resolve(signed.serialize());
        signature = await connection.sendRawTransaction(rawTx);
      } else {
        throw new Error("Connected wallet does not support transaction signing.");
      }

      await connection.confirmTransaction(
        { signature, blockhash, lastValidBlockHeight },
        "confirmed"
      );
      setTxSignature(signature);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Devnet Memo transaction failed (ensure Devnet SOL balance > 0)."
      );
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div
      className="mt-4 rounded-xl p-4"
      style={{
        backgroundColor: "var(--bg-subcard)",
        border: "1px solid var(--border-card)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p
            className="font-mono-num text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5"
            style={{ color: "var(--text-primary)" }}
          >
            <ShieldCheck className="h-3.5 w-3.5" style={{ color: "var(--accent-teal)" }} />
            {simpleMode ? "Save Audit Proof On-Chain (Optional)" : "Solana Devnet On-Chain Attestation"}
          </p>
          <p className="mt-0.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
            {simpleMode ? (
              "Optionally sign with your Solana wallet to record a timestamped health-check receipt on Solana Devnet."
            ) : (
              <>
                Anchor this unsigned Squads V4 audit digest onto Devnet via Memo Program (
                <span className="font-mono-num">MemoSq4g...mfcHr</span> · 0 SOL/SPL transfer, human wallet click only)
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!simpleMode && (
            <button
              type="button"
              onClick={() => setPaperPreviewOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono-num text-[11px] font-semibold transition"
              style={{
                backgroundColor: "var(--bg-card)",
                color: "var(--text-secondary)",
                border: "1px solid var(--border-card)",
              }}
            >
              <FileCheck2 className="h-3.5 w-3.5" />
              {paperPreviewOpen ? "Hide Paper Preview" : "Paper Execution Preview"}
            </button>
          )}

          {!connectedPubkey ? (
            <button
              type="button"
              onClick={() => void handleConnect()}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono-num text-[11px] font-bold transition"
              style={{
                backgroundColor: "var(--accent-primary)",
                color: "var(--accent-primary-text)",
              }}
            >
              <Wallet className="h-3.5 w-3.5" />
              Connect Phantom / Solflare
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={committing}
                onClick={() => void handleCommitDevnetMemo()}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono-num text-[11px] font-bold transition disabled:opacity-50"
                style={{
                  backgroundColor: "var(--accent-primary)",
                  color: "var(--accent-primary-text)",
                }}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {committing ? "Signing Devnet TX..." : "Commit Memo to Devnet"}
              </button>
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                className="rounded-lg px-2.5 py-1.5 font-mono-num text-[11px] font-semibold transition"
                style={{
                  backgroundColor: "var(--bg-card)",
                  color: "var(--text-muted)",
                  border: "1px solid var(--border-card)",
                }}
              >
                {walletName}: {connectedPubkey.slice(0, 4)}...{connectedPubkey.slice(-4)} (Disconnect)
              </button>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div
          className="mt-2.5 rounded-lg px-3 py-2 text-xs"
          style={{
            backgroundColor: "var(--accent-danger-bg)",
            color: "var(--accent-danger)",
            border: "1px solid var(--border-card)",
          }}
        >
          {errorMsg}
        </div>
      )}

      {txSignature && (
        <div
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs"
          style={{
            backgroundColor: "var(--accent-teal-bg)",
            color: "var(--accent-teal)",
            border: "1px solid var(--border-card)",
          }}
        >
          <span className="inline-flex items-center gap-1.5 font-mono-num font-semibold">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Devnet Attestation Confirmed: {txSignature.slice(0, 10)}...{txSignature.slice(-8)}
          </span>
          <a
            href={`https://solscan.io/tx/${txSignature}?cluster=devnet`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono-num font-bold underline"
          >
            View on Solscan Devnet
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      {paperPreviewOpen && (
        <div
          className="mt-3 rounded-lg p-3"
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-mono-num font-bold" style={{ color: "var(--text-primary)" }}>
              Paper Execution Preview (Solana Devnet Memo Instruction)
            </span>
            <span className="font-mono-num" style={{ color: "var(--text-muted)" }}>
              {memoByteLength} / 566 bytes · Digest {proposal.attestationDigest}
            </span>
          </div>
          <pre
            className="mt-2 overflow-x-auto rounded-md p-2.5 font-mono-num text-[11px]"
            style={{
              backgroundColor: "var(--bg-subcard)",
              color: "var(--text-secondary)",
            }}
          >
            {JSON.stringify(
              {
                cluster: "devnet",
                rpcUrl: DEVNET_RPC_URL,
                programId: MEMO_PROGRAM_ID.toBase58(),
                signer: connectedPubkey ?? "<CONNECT_PHANTOM_OR_SOLFLARE_DEVNET>",
                memoPayload: JSON.parse(memoText),
              },
              null,
              2
            )}
          </pre>
        </div>
      )}
    </div>
  );
}
