// useCanvasNodes — owns the pure canvas-graph state slice that was previously
// inline in CreationDesk. View state (pan/zoom, viewport, inline editor,
// pending generate) and DOM-coupled handlers stay in the desk; this hook only
// holds the node graph and its derived projections so that snapshots,
// selection, and link drafts can be reasoned about as a unit.
//
// Session binding: the desk remounts on sessionId change (key={deskSessionId}),
// so lazy initializers re-run and we get a clean graph per session. The
// restoredSession-sync effect below is a safety net for the case where the
// parent pushes a new sessionSnapshot for the SAME sessionId (e.g. the remote
// sync merges in a richer snapshot after mount) — in that narrow case we adopt
// the restored graph only if the user hasn't started editing yet (current
// graph is still empty). We never clobber a graph the user has built.

import { useEffect, useMemo, useRef, useState } from 'react';
import { canvasGraphAdjacency, canvasReachableNodeIds } from '../util/canvasGeometry.js';

function safeNodeList(nodes) {
  return Array.isArray(nodes) ? nodes.filter((node) => node && typeof node === 'object' && node.id) : [];
}

function safeLinkList(links) {
  return Array.isArray(links) ? links.filter((link) => link && typeof link === 'object' && link.fromId && link.toId) : [];
}

export function useCanvasNodes(restoredSession) {
  const [canvasNodes, setCanvasNodes] = useState(() => safeNodeList(restoredSession?.canvasNodes));
  const canvasNodesRef = useRef(canvasNodes);
  const [canvasCustomLinks, setCanvasCustomLinks] = useState(() => safeLinkList(restoredSession?.canvasCustomLinks));
  const [selectedCanvasNodeId, setSelectedCanvasNodeId] = useState(() => (
    restoredSession?.selectedCanvasNodeId || ''
  ));
  const [canvasLinkDraft, setCanvasLinkDraft] = useState(null);

  useEffect(() => {
    canvasNodesRef.current = canvasNodes;
  }, [canvasNodes]);

  // Safety net: if the parent pushes a richer restoredSession for the same
  // session (remote sync landing after mount) AND the user hasn't added any
  // nodes yet, adopt the restored graph. Once the user has touched the canvas,
  // their work wins — the desk's own saveCurrentSession effect will reconcile
  // upstream. This guard is what prevents cross-session bleed: a stale
  // restoredSession arriving for a *different* session is filtered out by the
  // desk's key-based remount, and a late arrival for the *same* session only
  // fills an empty canvas rather than overwriting an edited one.
  const restoredSessionIdRef = useRef(restoredSession?.sessionId || null);
  useEffect(() => {
    const nextSessionId = restoredSession?.sessionId || null;
    if (nextSessionId && nextSessionId === restoredSessionIdRef.current) {
      const restoredNodes = safeNodeList(restoredSession?.canvasNodes);
      if (canvasNodesRef.current.length === 0 && restoredNodes.length > 0) {
        setCanvasNodes(restoredNodes);
        setCanvasCustomLinks(safeLinkList(restoredSession?.canvasCustomLinks));
        if (restoredSession?.selectedCanvasNodeId) {
          setSelectedCanvasNodeId(restoredSession.selectedCanvasNodeId);
        }
      }
    }
    restoredSessionIdRef.current = nextSessionId;
  }, [restoredSession?.sessionId, restoredSession?.canvasNodes, restoredSession?.canvasCustomLinks, restoredSession?.selectedCanvasNodeId]);

  const canvasNodeMap = useMemo(
    () => new Map(safeNodeList(canvasNodes).map((node) => [node.id, node])),
    [canvasNodes]
  );

  const canvasEdges = useMemo(() => {
    const edges = [];
    const seen = new Set();
    const pushEdge = (fromId, toId, type = 'lineage') => {
      if (!fromId || !toId || fromId === toId) return;
      const from = canvasNodeMap.get(fromId);
      const to = canvasNodeMap.get(toId);
      if (!from || !to) return;
      const id = `${fromId}-${toId}`;
      if (seen.has(id)) return;
      seen.add(id);
      edges.push({ id, from, to, type });
    };
    safeNodeList(canvasNodes).forEach((node) => pushEdge(node.parentId, node.id, 'lineage'));
    safeLinkList(canvasCustomLinks).forEach((link) => pushEdge(link.fromId, link.toId, 'custom'));
    return edges;
  }, [canvasNodes, canvasCustomLinks, canvasNodeMap]);

  const canvasLinkPreview = useMemo(() => {
    if (!canvasLinkDraft?.fromId) return null;
    const from = canvasNodeMap.get(canvasLinkDraft.fromId);
    if (!from) return null;
    return { from, point: canvasLinkDraft.point || null };
  }, [canvasLinkDraft, canvasNodeMap]);

  const adjacency = useMemo(
    () => canvasGraphAdjacency(canvasNodes, canvasCustomLinks),
    [canvasNodes, canvasCustomLinks]
  );
  const childNodeIds = useMemo(
    () => canvasReachableNodeIds(adjacency.children, selectedCanvasNodeId),
    [adjacency, selectedCanvasNodeId]
  );
  const parentNodeIds = useMemo(
    () => canvasReachableNodeIds(adjacency.parents, selectedCanvasNodeId),
    [adjacency, selectedCanvasNodeId]
  );

  const linkedNodeIds = useMemo(() => {
    if (!canvasLinkDraft?.fromId) return new Set();
    return new Set([
      canvasLinkDraft.fromId,
      ...canvasEdges
        .filter((edge) => edge.from.id === canvasLinkDraft.fromId || edge.to.id === canvasLinkDraft.fromId)
        .flatMap((edge) => [edge.from.id, edge.to.id])
    ]);
  }, [canvasEdges, canvasLinkDraft?.fromId]);

  const selectedCanvasNode = canvasNodeMap.get(selectedCanvasNodeId) || null;

  return {
    canvasNodes,
    setCanvasNodes,
    canvasNodesRef,
    canvasCustomLinks,
    setCanvasCustomLinks,
    selectedCanvasNodeId,
    setSelectedCanvasNodeId,
    canvasLinkDraft,
    setCanvasLinkDraft,
    canvasNodeMap,
    canvasEdges,
    canvasLinkPreview,
    childNodeIds,
    parentNodeIds,
    linkedNodeIds,
    selectedCanvasNode
  };
}
