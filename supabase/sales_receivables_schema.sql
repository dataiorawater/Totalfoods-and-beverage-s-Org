-- =============================================================================
-- Sales Order Receivables & Payment Ledger (Pre-Order & Motocycle)
-- Supports driver POD payment collection (cash/transfer + mandatory proof photo)
-- and partial / subsequent settlement installments in the Customer Receivables menu.
-- =============================================================================

create table if not exists public.sales_order_receivables (
  order_key text primary key,
  parent_order_number text not null default '',
  sales_channel text not null check (sales_channel in ('preorder', 'motorcycle')),
  customer_name text not null default '',
  customer_phone text not null default '',
  salesperson_id text not null default '',
  salesperson_name text not null default '',
  delivery_date text not null default '',
  delivered_at timestamptz,
  driver_id text not null default '',
  driver_name text not null default '',
  vehicle_plate text not null default '',
  pod_id text not null default '',
  expected_amount numeric(12, 2) not null default 0 check (expected_amount >= 0),
  paid_amount numeric(12, 2) not null default 0 check (paid_amount >= 0),
  remaining_amount numeric(12, 2) generated always as (greatest(expected_amount - paid_amount, 0)) stored,
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'partial', 'paid', 'voided')),
  unpaid_reason text not null default '',
  last_payment_method text not null default '',
  last_payment_at timestamptz,
  last_proof_photo_url text not null default '',
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sales_order_receivables_status_channel
  on public.sales_order_receivables (payment_status, sales_channel, delivery_date desc);

create index if not exists idx_sales_order_receivables_customer
  on public.sales_order_receivables (customer_name, updated_at desc);

create index if not exists idx_sales_order_receivables_salesperson
  on public.sales_order_receivables (salesperson_id, payment_status);

create index if not exists idx_sales_order_receivables_parent_order
  on public.sales_order_receivables (parent_order_number);

create table if not exists public.sales_payment_transactions (
  id uuid primary key default gen_random_uuid(),
  receivable_order_key text not null references public.sales_order_receivables(order_key) on delete cascade,
  parent_order_number text not null default '',
  sales_channel text not null check (sales_channel in ('preorder', 'motorcycle')),
  customer_name text not null default '',
  amount numeric(12, 2) not null check (amount > 0),
  payment_method text not null check (payment_method in ('cash', 'transfer')),
  proof_photo_url text not null default '',
  collection_stage text not null default 'driver_pod' check (collection_stage in ('driver_pod', 'settlement')),
  collected_by_id text not null default '',
  collected_by_name text not null default '',
  collected_by_role text not null default '',
  collected_at timestamptz not null default now(),
  note text not null default '',
  is_voided boolean not null default false,
  void_reason text not null default '',
  voided_by text not null default '',
  voided_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_sales_payment_tx_receivable
  on public.sales_payment_transactions (receivable_order_key, collected_at desc);

create index if not exists idx_sales_payment_tx_collected_at
  on public.sales_payment_transactions (collected_at desc)
  where is_voided = false;

-- RLS Policies (matching application pattern)
alter table public.sales_order_receivables enable row level security;
alter table public.sales_payment_transactions enable row level security;

drop policy if exists "sales_order_receivables_all_access" on public.sales_order_receivables;
create policy "sales_order_receivables_all_access"
  on public.sales_order_receivables
  for all
  to anon, authenticated
  using (true)
  with check (true);

drop policy if exists "sales_payment_transactions_all_access" on public.sales_payment_transactions;
create policy "sales_payment_transactions_all_access"
  on public.sales_payment_transactions
  for all
  to anon, authenticated
  using (true)
  with check (true);

-- Enable Supabase Realtime
do $$
begin
  alter publication supabase_realtime add table public.sales_order_receivables;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.sales_payment_transactions;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
