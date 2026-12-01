---
title: "How Sveltos controls what gets deployed first, and what waits"
description: "Four ways to control the order in which resources reach your clusters: ordered Helm charts, dependsOn, maxUpdate with validateHealth, and ClusterPromotion."
pubDate: "2026-11-28"
tag: "Demo"
videoUrl: "https://www.youtube.com/watch?v=aXH0Tr9CNiI"
---

# Controlling Deployment Order

Sveltos gives you four ways to control the order in which resources reach your clusters. This video shows each one and when to use it.

## Ordered Helm charts
When a ClusterProfile lists several Helm charts, Sveltos deploys them in the order you wrote them. If a chart needs another one to be present first, such as a CNI before an application, list them in that order.

## dependsOn
A ClusterProfile can depend on other ClusterProfiles. Sveltos deploys the dependency on a cluster first and starts the dependent profile only when that is done. This splits a platform into layers, for example a monitoring stack that needs cert-manager.

## maxUpdate and validateHealth
These two settings control the order across clusters. `maxUpdate` limits how many matching clusters are updated at the same time. `validateHealth` runs checks on each cluster after a deployment. Together, a bad change stops at the first batch instead of reaching every cluster.

## ClusterPromotion
A ClusterPromotion moves a change through stages, for example dev, then staging, then production. A stage starts only after the previous one is deployed and healthy.

The demo runs on kind clusters, and you can reproduce each step yourself.

https://www.youtube.com/watch?v=aXH0Tr9CNiI
